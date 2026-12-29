// Text-to-speech in voice calls: /join binds a text channel to a VC and reads messages aloud.
const {
	joinVoiceChannel, createAudioPlayer, createAudioResource, entersState,
	AudioPlayerStatus, VoiceConnectionStatus, NoSubscriberBehavior, StreamType,
} = require('@discordjs/voice');
const prism = require('prism-media');
const googleTTS = require('google-tts-api');
const {
	EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, PermissionFlagsBits, GatewayOpcodes,
} = require('discord.js');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
const voices = require('./voices');
const slang = require('./slang');
const callStats = require('./callStats');

const MAX_CHARS = 300;
const MAX_QUEUE = 20; // at most 25, so /queue's menu can show them all
const MAX_PER_PERSON = 5; // messages one person can have waiting
const EDGE_TIMEOUT_MS = 8_000;
const EDGE_COOLOFF_MS = 60_000; // after Edge fails, use Google for this long instead of waiting on Edge every time
const GOOGLE_TIMEOUT_MS = 6_000;
const MAX_PLAY_MS = 45_000; // no single message can hold up the queue for longer than this
const PANEL_DEBOUNCE_MS = 3_000;

const sessions = new Map(); // guildId -> session

const get = guildId => sessions.get(guildId);

// ---------- joining and leaving ----------

async function join({ guild, voiceChannel, textChannel, startedBy }) {
	const connection = joinVoiceChannel({
		channelId: voiceChannel.id,
		guildId: guild.id,
		adapterCreator: guild.voiceAdapterCreator,
		selfDeaf: true,
	});
	try {
		await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
	} catch (e) {
		connection.destroy();
		throw new Error('Could not connect to the voice channel in time.');
	}

	const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
	player.on('error', e => console.warn('[tts] player:', e.message));
	connection.subscribe(player);

	const s = {
		guild, connection, player,
		voiceChannelId: voiceChannel.id,
		textChannelId: textChannel.id,
		startedBy: startedBy.id,
		startedAt: Date.now(),
		panelMsg: null,
		panelTimer: null,
		queue: [],
		busy: false,
		current: null, // the message being prepared or read now
		playing: false,
		lastSpeaker: null, // whose name was said last, so it isn't repeated until someone else talks
		people: new Map(), // userId -> { ms, since, messages }, for the call summary
		statuses: [], // voice channel statuses seen during the call, oldest first
		ended: false,
	};
	sessions.set(guild.id, s);
	syncPeople(s);
	requestStatus(s);

	// Standard pattern: a Disconnected connection either reconnects (e.g. bot moved) or is gone for good.
	connection.on(VoiceConnectionStatus.Disconnected, async () => {
		try {
			await Promise.race([
				entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
				entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
			]);
		} catch {
			leave(guild.id, 'I was disconnected');
		}
	});
	connection.on(VoiceConnectionStatus.Destroyed, () => leave(guild.id, 'I was disconnected'));
	return s;
}

// Safe to call more than once.
function leave(guildId, reason = 'someone used /leave') {
	const s = sessions.get(guildId);
	if (!s || s.ended) return false;
	s.ended = true;
	sessions.delete(guildId);
	clearTimeout(s.panelTimer);
	s.queue.length = 0;
	s.player.stop(true);
	if (s.connection.state.status !== VoiceConnectionStatus.Destroyed) s.connection.destroy();
	const now = Date.now();
	s.endedAt = now;
	for (const p of s.people.values()) stopTimer(p, now);
	try {
		callStats.record(guildId, { ms: now - s.startedAt, at: s.startedAt, channel: callName(s), people: s.people });
	} catch (e) {
		console.warn('[tts] call stats:', e.message);
	}
	postSummary(s, reason).catch(e => console.warn('[tts] summary:', e.message));
	return true;
}

// Posts the summary as a new message and shrinks the old panel. If posting fails, the panel becomes the summary.
async function postSummary(s, reason) {
	const summary = buildSummary(s, reason);
	let posted = false;
	try {
		const channel = s.guild.channels.cache.get(s.textChannelId) ?? await s.guild.channels.fetch(s.textChannelId);
		await channel.send(summary);
		posted = true;
	} catch (e) {
		console.warn('[tts] could not post the call summary:', e.message);
	}
	await s.panelMsg?.edit(posted ? buildEndedPanel(s) : summary);
}

// Stops the message being read now; the queue carries on.
function skip(guildId) {
	const s = sessions.get(guildId);
	if (!s?.current) return false;
	if (s.playing) {
		if (s.current.named) s.lastSpeaker = null; // the name was in the skipped message, so say it again
		s.player.stop(true);
	} else {
		s.current.skipped = true; // still being prepared
	}
	return true;
}

// Removes waiting messages by id, or all of them.
function dropQueued(s, ids) {
	s.queue = ids ? s.queue.filter(item => !ids.includes(item.id)) : [];
	prefetch(s);
}

// For /leave, /skip and the panel buttons: you have to be in the call (or have Manage Server).
function checkInCall(member) {
	const s = sessions.get(member.guild.id);
	if (!s) return { error: "I'm not in a call right now. Use `/join` while you're in a voice channel." };
	const admin = member.permissions?.has(PermissionFlagsBits.ManageGuild);
	if (!admin && member.voice?.channelId !== s.voiceChannelId) {
		return { error: `You need to be in <#${s.voiceChannelId}> to do that.` };
	}
	return { s };
}

// ---------- reading messages ----------

function cleanText(message) {
	const { guild } = message;
	let t = message.content ?? '';
	t = t.replace(/\[([^\]]*)\]\(\s*<?https?:\/\/[^)]*\)/gi, ' $1 '); // [text](link) -> text
	t = t.replace(/\|\|[\s\S]*?\|\|/g, ' spoiler ');
	t = t.replace(/```[\s\S]*?```/g, ' code block ');
	t = t.replace(/<a?:(\w+):\d+>/g, ' $1 ');
	t = t.replace(/<@!?(\d+)>/g, (_, id) => {
		const m = guild.members.cache.get(id);
		return ` ${m ? voices.spokenName(m) : 'someone'} `;
	});
	t = t.replace(/<@&(\d+)>/g, (_, id) => ` ${guild.roles.cache.get(id)?.name ?? 'a role'} `);
	t = t.replace(/<#(\d+)>/g, (_, id) => ` ${guild.channels.cache.get(id)?.name ?? 'a channel'} `);
	t = t.replace(/<t:\d+(:\w)?>/g, ' a time ');
	t = t.replace(/<?(?:https?:\/\/|\bwww\.|\bdiscord\.gg\/)\S+/gi, ' '); // links aren't read
	t = t.replace(/[*_~`>|]/g, ' ');
	t = t.replace(/\s+/g, ' ').trim();
	t = t.replace(/([^\d\s])\1{3,}/gu, '$1$1$1'); // aaaaaaaa -> aaa
	t = t.replace(/(?<!\S)(\S+)(?: \1(?!\S)){3,}/giu, '$1 $1 $1'); // lol lol lol lol lol -> lol lol lol
	t = slang.expand(guild.id, t);
	if (t.length > MAX_CHARS) t = `${t.slice(0, MAX_CHARS)}...`;
	return t;
}

async function onMessage(message) {
	if (!message.guild || message.author?.bot) return;
	const s = sessions.get(message.guild.id);
	if (!s || message.channelId !== s.textChannelId) return;
	const member = message.member;
	if (!member || member.voice?.channelId !== s.voiceChannelId) return;
	const raw = message.content ?? '';
	if (raw.startsWith('/') || raw.startsWith('!')) return;

	// Links, images, files and stickers aren't read, so a message with nothing else in it is ignored.
	const text = cleanText(message);
	if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text)) return;

	const waiting = s.queue.filter(item => item.memberId === member.id).length;
	if (s.queue.length >= MAX_QUEUE || waiting >= MAX_PER_PERSON) {
		await message.react('⏳').catch(() => {}); // shows that this one won't be read
		return;
	}
	const { voice, spokenName } = voices.resolve(member);
	s.queue.push({ id: String(nextId++), memberId: member.id, spokenName, text, voice });
	prefetch(s);
	pump(s);
}

let nextId = 1;

// "kyra says hello", or just "hello" if kyra was also the last one to talk.
function spokenLine(s, { memberId, spokenName, text }) {
	return s.lastSpeaker === memberId ? text : `${spokenName} says ${text}`;
}

// The message's audio. It's only made again if the line changed since it was prepared (e.g. a skip brought the name back).
function audioFor(s, item) {
	const line = spokenLine(s, item);
	if (item.prepared?.line !== line) item.prepared = { line, audio: synthesize(line, item.voice) };
	return item.prepared.audio;
}

// Prepares the next message while the current one plays, so there's no gap between them.
function prefetch(s) {
	if (s.playing && !s.ended && s.queue.length) audioFor(s, s.queue[0]);
}

async function pump(s) {
	if (s.busy) return;
	s.busy = true;
	while (s.queue.length && !s.ended) {
		s.current = s.queue.shift();
		try {
			await read(s, s.current);
		} catch (e) {
			console.warn('[tts] read:', e.message); // carry on with the next message
		}
		s.playing = false;
		s.current = null;
	}
	s.busy = false;
}

async function read(s, item) {
	const mp3 = await audioFor(s, item);
	if (!mp3 || s.ended || item.skipped) return;
	const ffmpeg = new prism.FFmpeg({ args: voices.ffmpegArgs() });
	ffmpeg.on('error', e => console.warn('[tts] ffmpeg:', e.message));
	ffmpeg.end(mp3);
	s.player.play(createAudioResource(ffmpeg, { inputType: StreamType.Raw }));
	s.playing = true;
	// Only count messages that really play, so a failed one can't swallow the name.
	item.named = s.lastSpeaker !== item.memberId;
	s.lastSpeaker = item.memberId;
	person(s, item.memberId).messages++;
	prefetch(s);
	await waitIdle(s.player);
}

// Edge's neural voice, or the free Google Translate voice if Edge fails.
const escapeXml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
let edgeDownUntil = 0;

async function edgeSynth(text, voice) {
	const edge = new MsEdgeTTS();
	let timer;
	try {
		const read = (async () => {
			await edge.setMetadata(voice.edge, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
			const chunks = [];
			const { audioStream } = edge.toStream(escapeXml(text), { rate: voice.rate, pitch: voice.pitchShift });
			for await (const c of audioStream) chunks.push(c);
			return Buffer.concat(chunks);
		})();
		const timeout = new Promise((_, reject) => {
			timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { timedOut: true })), EDGE_TIMEOUT_MS);
		});
		const mp3 = await Promise.race([read, timeout]);
		if (!mp3.length) throw Object.assign(new Error('no audio returned'), { noAudio: true });
		return mp3;
	} finally {
		clearTimeout(timer);
		edge.close();
	}
}

// Returns an mp3, or null if both services failed. Never throws.
async function synthesize(text, voice) {
	if (Date.now() >= edgeDownUntil) {
		try {
			// Edge drops a connection now and then, so try twice, unless it already used up the whole timeout.
			return await edgeSynth(text, voice).catch(e => {
				if (e.timedOut) throw e;
				return edgeSynth(text, voice);
			});
		} catch (e) {
			// No audio means Edge couldn't say this text, not that it's down.
			if (!e.noAudio) edgeDownUntil = Date.now() + EDGE_COOLOFF_MS;
			console.warn('[tts] Edge voice failed, using the Google voice:', e.message);
		}
	}
	try {
		const parts = await googleTTS.getAllAudioBase64(text, { lang: 'en', host: voice.host, splitPunct: ',.?!;:', timeout: GOOGLE_TIMEOUT_MS });
		return Buffer.concat(parts.map(p => Buffer.from(p.base64, 'base64')));
	} catch (e) {
		console.warn('[tts] google translate:', e.message);
		return null;
	}
}

// Resolves when the message finishes, fails, is skipped, or has played for too long.
function waitIdle(player) {
	return new Promise(resolve => {
		const done = () => {
			clearTimeout(timer);
			player.off(AudioPlayerStatus.Idle, done);
			player.off('error', done);
			resolve();
		};
		const timer = setTimeout(() => {
			player.stop(true);
			done();
		}, MAX_PLAY_MS);
		player.on(AudioPlayerStatus.Idle, done);
		player.on('error', done);
	});
}

// ---------- voice channel changes ----------

function humansIn(s) {
	const vc = s.guild.channels.cache.get(s.voiceChannelId);
	return vc ? [...vc.members.values()].filter(m => !m.user.bot) : [];
}

function person(s, id) {
	if (!s.people.has(id)) s.people.set(id, { ms: 0, since: null, messages: 0 });
	return s.people.get(id);
}

function stopTimer(p, now) {
	if (p.since === null) return;
	p.ms += now - p.since;
	p.since = null;
}

// Starts the timer of anyone who is in the call and stops it for anyone who isn't.
function syncPeople(s) {
	const now = Date.now();
	const here = new Set(humansIn(s).map(m => m.id));
	for (const id of here) person(s, id).since ??= now;
	for (const [id, p] of s.people) if (!here.has(id)) stopTimer(p, now);
}

// discord.js doesn't handle voice channel statuses, so ask the gateway directly. The answer arrives in onRaw.
function requestStatus(s) {
	try {
		s.guild.shard.send({ op: GatewayOpcodes.RequestChannelInfo, d: { guild_id: s.guild.id, fields: ['status'] } });
	} catch (e) {
		console.warn('[tts] channel status:', e.message);
	}
}

function onRaw(packet) {
	if (packet.t !== 'CHANNEL_INFO' && packet.t !== 'VOICE_CHANNEL_STATUS_UPDATE') return;
	const s = sessions.get(packet.d.guild_id);
	if (!s) return;
	const channels = packet.t === 'CHANNEL_INFO' ? packet.d.channels : [packet.d];
	const status = channels?.find(c => c.id === s.voiceChannelId)?.status?.trim();
	// Cleared statuses are ignored: the summary should still show what it was.
	if (status && status !== s.statuses.at(-1)) s.statuses.push(status);
}

function onVoiceStateUpdate(oldState, newState) {
	const s = sessions.get(newState.guild.id);
	if (!s) return;
	const botId = newState.client.user.id;

	if (newState.id === botId) {
		if (!newState.channelId) return leave(s.guild.id, 'I was disconnected');
		if (newState.channelId !== s.voiceChannelId) { // someone moved the bot
			s.voiceChannelId = newState.channelId;
			requestStatus(s);
		}
	} else if (oldState.channelId !== s.voiceChannelId && newState.channelId !== s.voiceChannelId) {
		return; // not our call
	}

	syncPeople(s);
	if (humansIn(s).length === 0) return leave(s.guild.id, 'everyone left the call');
	schedulePanelUpdate(s);
}

function schedulePanelUpdate(s) {
	if (!s.panelMsg) return;
	clearTimeout(s.panelTimer);
	s.panelTimer = setTimeout(() => {
		if (!s.ended) s.panelMsg.edit(buildPanel(s)).catch(e => console.warn('[tts] panel edit:', e.message));
	}, PANEL_DEBOUNCE_MS);
}

// ---------- embeds ----------

function duration(ms) {
	const mins = Math.floor(ms / 60_000);
	if (mins < 1) return 'less than a minute';
	const h = Math.floor(mins / 60);
	return h ? `${h}h ${mins % 60}m` : `${mins}m`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const callName = s => s.guild.channels.cache.get(s.voiceChannelId)?.name ?? 'the voice channel';

// What the "join the call" message turns into once the summary is posted.
function buildEndedPanel(s) {
	const embed = new EmbedBuilder()
		.setColor('Grey')
		.setDescription(`📴 Call ended. TTS in **${callName(s)}** has stopped.`);
	return { embeds: [embed], components: [] };
}

// One line per person, longest stay first, within Discord's 1024 character field limit.
function attendance(s) {
	const everyone = [...s.people].sort(([, a], [, b]) => b.ms - a.ms);
	const lines = [];
	let length = 0;
	for (const [id, p] of everyone.slice(0, 20)) {
		const line = `<@${id}> · ${duration(p.ms)} · ${plural(p.messages, 'message')}`;
		if (length + line.length + 1 > 1000) break;
		lines.push(line);
		length += line.length + 1;
	}
	if (lines.length < everyone.length) lines.push(`and ${everyone.length - lines.length} more`);
	return lines.join('\n') || 'nobody';
}

function buildSummary(s, reason) {
	const total = [...s.people.values()].reduce((n, p) => n + p.messages, 0);
	const embed = new EmbedBuilder()
		.setColor('LuminousVividPink')
		.setTitle('📴 Call summary')
		.setDescription(`TTS in **${callName(s)}** has stopped (${reason}).`)
		.addFields(
			{ name: 'Started by', value: `<@${s.startedBy}>`, inline: true },
			{ name: 'Lasted', value: duration(s.endedAt - s.startedAt), inline: true },
			{ name: 'Messages read', value: String(total), inline: true },
		)
		.setTimestamp();
	if (s.statuses.length) {
		const text = s.statuses.join(' → ');
		embed.addFields({ name: 'Channel status', value: text.length > 1024 ? `…${text.slice(-1023)}` : text });
	}
	embed.addFields({ name: `Who was there (${s.people.size})`, value: attendance(s) });
	return { embeds: [embed], components: [] };
}

// The public "join the call" message.
function buildPanel(s) {
	const vc = s.guild.channels.cache.get(s.voiceChannelId);
	const embed = new EmbedBuilder().setTimestamp();
	const listeners = humansIn(s);
	let list = listeners.slice(0, 20).map(m => `<@${m.id}>`).join(', ');
	if (listeners.length > 20) list += ` and ${listeners.length - 20} more`;
	embed.setColor('LuminousVividPink')
		.setTitle(`🔊 TTS is on in ${vc?.name ?? 'voice'}`)
		.setDescription(`Messages in <#${s.textChannelId}> from people in the call are read out loud. Hop in!`)
		.addFields(
			{ name: 'Started by', value: `<@${s.startedBy}>`, inline: true },
			{ name: 'Reading messages in', value: `<#${s.textChannelId}>`, inline: true },
			{ name: `Listening (${listeners.length})`, value: list || 'nobody yet' },
		)
		.setFooter({ text: 'Pick your voice with /voice' });
	const row = new ActionRowBuilder().addComponents(
		new ButtonBuilder()
			.setStyle(ButtonStyle.Link)
			.setLabel('Join Call')
			.setEmoji('🔊')
			.setURL(`https://discord.com/channels/${s.guild.id}/${s.voiceChannelId}`),
	);
	return { embeds: [embed], components: [row] };
}

// For /queue: what's being read, what's next, and a menu to skip certain messages.
function buildQueue(s) {
	const short = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
	const label = (item, max) => short(`${item.spokenName}: ${item.text}`, max);
	const embed = new EmbedBuilder()
		.setColor('LuminousVividPink')
		.setTitle(`📜 TTS queue (${s.queue.length} waiting)`)
		.setDescription([
			`**Now:** ${s.current ? label(s.current, 100) : 'nothing'}`,
			'',
			...s.queue.map((item, i) => `**${i + 1}.** ${label(item, 100)}`),
		].join('\n'))
		.setFooter({ text: 'Use /skip for the message being read now' });
	const buttons = new ActionRowBuilder().addComponents(
		new ButtonBuilder().setCustomId('tts:refresh').setStyle(ButtonStyle.Secondary).setLabel('Refresh').setEmoji('🔄'),
		new ButtonBuilder().setCustomId('tts:clear').setStyle(ButtonStyle.Danger).setLabel('Clear all').setEmoji('🗑️').setDisabled(!s.queue.length),
	);
	if (!s.queue.length) return { embeds: [embed], components: [buttons] };
	const menu = new StringSelectMenuBuilder()
		.setCustomId('tts:drop')
		.setPlaceholder('Pick messages to skip')
		.setMinValues(1)
		.setMaxValues(s.queue.length)
		.addOptions(s.queue.map((item, i) => ({ label: short(`${i + 1}. ${item.spokenName}: ${item.text}`, 100), value: item.id })));
	return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu), buttons] };
}

const previewButton = () => new ButtonBuilder().setCustomId('tts:preview').setStyle(ButtonStyle.Primary).setLabel('Hear my voice').setEmoji('🔊');
const previewButtonRow = () => new ActionRowBuilder().addComponents(previewButton());

// Picking a voice here plays a private sample without changing anything.
function previewMenuRow() {
	return new ActionRowBuilder().addComponents(
		new StringSelectMenuBuilder()
			.setCustomId('tts:hear')
			.setPlaceholder('Hear a voice first')
			.addOptions(Object.entries(voices.PRESETS).map(([tag, v]) => ({ label: `${v.name} · ${v.label} ${v.gender.toLowerCase()}`, value: tag, emoji: v.emoji }))),
	);
}

// The private control panel for whoever ran /join.
function buildControls(member) {
	const { key, voice, reason } = voices.resolve(member);
	const embed = new EmbedBuilder()
		.setColor('LuminousVividPink')
		.setTitle('🎛️ TTS controls')
		.setDescription([
			'`/leave` stop TTS and leave the call',
			'`/skip` skip the message being read',
			'`/queue` see what\'s waiting and skip certain messages',
			'`/voice` change your voice, speed or pitch (it follows you to every server)',
			'`/nickname-say` fix how your name is said',
			'`/slang` words that are read in full, like brb',
			'`/voices` list every voice and see which one you have',
			'',
			'Or pick a voice from the dropdown below.',
		].join('\n'))
		.addFields({ name: 'Your voice', value: `${voice.emoji} **${voice.title}** (${reason})\n${voices.describeTuning(voice)}` });

	const menu = new StringSelectMenuBuilder()
		.setCustomId('tts:voice')
		.setPlaceholder('Pick your voice')
		.addOptions(Object.entries(voices.PRESETS).map(([tag, v]) => ({
			label: `${v.name} · ${v.label} ${v.gender.toLowerCase()}`,
			value: tag,
			emoji: v.emoji,
			description: tag === voices.DEFAULT ? 'Default voice' : `Or nickname tag: ${tag} |`,
			default: tag === key,
		})));
	const buttons = new ActionRowBuilder().addComponents(
		new ButtonBuilder().setCustomId('tts:skip').setStyle(ButtonStyle.Secondary).setLabel('Skip').setEmoji('⏭️'),
		new ButtonBuilder().setCustomId('tts:queue').setStyle(ButtonStyle.Secondary).setLabel('Queue').setEmoji('📜'),
		previewButton(),
		new ButtonBuilder().setCustomId('tts:leave').setStyle(ButtonStyle.Danger).setLabel('Leave').setEmoji('👋'),
	);
	return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu), previewMenuRow(), buttons] };
}

module.exports = {
	get, join, leave, skip, checkInCall, onMessage, onVoiceStateUpdate, onRaw, dropQueued, cleanText, synthesize,
	buildPanel, buildControls, buildQueue, previewButtonRow, previewMenuRow, duration, plural,
};
