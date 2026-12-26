// Text-to-speech in voice calls: /join binds a text channel to a VC and reads messages aloud.
const {
	joinVoiceChannel, createAudioPlayer, createAudioResource, entersState,
	AudioPlayerStatus, VoiceConnectionStatus, NoSubscriberBehavior, StreamType,
} = require('@discordjs/voice');
const prism = require('prism-media');
const googleTTS = require('google-tts-api');
const {
	EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, PermissionFlagsBits,
} = require('discord.js');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
const voices = require('./voices');

const NAME_REPEAT_MS = 30_000; // don't repeat "kyra says" for back-to-back messages
const MAX_CHARS = 300;
const MAX_QUEUE = 20;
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
		lastSpeaker: null,
		lastSpokeAt: 0,
		ended: false,
	};
	sessions.set(guild.id, s);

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
	s.panelMsg?.edit(buildPanel(s, reason)).catch(e => console.warn('[tts] panel edit:', e.message));
	return true;
}

// Stops the message being read now; the queue carries on.
function skip(guildId) {
	const s = sessions.get(guildId);
	if (!s || s.player.state.status === AudioPlayerStatus.Idle) return false;
	s.player.stop(true);
	return true;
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
	t = t.replace(/\|\|[\s\S]*?\|\|/g, ' spoiler ');
	t = t.replace(/```[\s\S]*?```/g, ' code block ');
	t = t.replace(/<a?:(\w+):\d+>/g, ' $1 ');
	t = t.replace(/<@!?(\d+)>/g, (_, id) => {
		const m = guild.members.cache.get(id);
		return ` ${m ? voices.parseNickname(m.displayName).name : 'someone'} `;
	});
	t = t.replace(/<@&(\d+)>/g, (_, id) => ` ${guild.roles.cache.get(id)?.name ?? 'a role'} `);
	t = t.replace(/<#(\d+)>/g, (_, id) => ` ${guild.channels.cache.get(id)?.name ?? 'a channel'} `);
	t = t.replace(/<t:\d+(:\w)?>/g, ' a time ');
	t = t.replace(/https?:\/\/\S+/gi, ' a link ');
	t = t.replace(/[*_~`>|]/g, ' ');
	t = t.replace(/\s+/g, ' ').trim();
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

	let text = cleanText(message);
	let verb = 'says';
	if (!text) {
		if (message.attachments.size) { text = message.attachments.size > 1 ? 'some files' : 'a file'; verb = 'sent'; }
		else if (message.stickers.size) { text = 'a sticker'; verb = 'sent'; }
		else return;
	}

	const { voice, spokenName } = voices.resolve(member);
	const now = Date.now();
	const sameSpeaker = s.lastSpeaker === member.id && now - s.lastSpokeAt < NAME_REPEAT_MS;
	s.lastSpeaker = member.id;
	s.lastSpokeAt = now;
	const line = sameSpeaker && verb === 'says' ? text : `${spokenName} ${verb} ${text}`;

	if (s.queue.length >= MAX_QUEUE) return;
	s.queue.push({ text: line, voice });
	pump(s);
}

async function pump(s) {
	if (s.busy) return;
	s.busy = true;
	try {
		while (s.queue.length && !s.ended) {
			const { text, voice } = s.queue.shift();
			const mp3 = await synthesize(text, voice);
			if (!mp3) continue;
			if (s.ended) break;
			const ffmpeg = new prism.FFmpeg({ args: voices.ffmpegArgs() });
			ffmpeg.on('error', e => console.warn('[tts] ffmpeg:', e.message));
			ffmpeg.end(mp3);
			const resource = createAudioResource(ffmpeg, { inputType: StreamType.Raw });
			s.player.play(resource);
			await waitIdle(s.player);
		}
	} finally {
		s.busy = false;
	}
}

// Edge's neural voice, or the free Google Translate voice if Edge fails.
const escapeXml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
let lastEdgeWarn = 0;

async function edgeSynth(text, voice) {
	const edge = new MsEdgeTTS();
	let timer;
	try {
		await edge.setMetadata(voice.edge, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
		const read = (async () => {
			const chunks = [];
			for await (const c of edge.toStream(escapeXml(text)).audioStream) chunks.push(c);
			return Buffer.concat(chunks);
		})();
		const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), 15_000); });
		const mp3 = await Promise.race([read, timeout]);
		if (!mp3.length) throw new Error('no audio returned');
		return mp3;
	} finally {
		clearTimeout(timer);
		edge.close();
	}
}

async function synthesize(text, voice) {
	try {
		// Edge drops a connection now and then, so try twice before falling back.
		return await edgeSynth(text, voice).catch(() => edgeSynth(text, voice));
	} catch (e) {
		// Warn at most once a minute so an outage doesn't flood the logs.
		if (Date.now() - lastEdgeWarn > 60_000) {
			lastEdgeWarn = Date.now();
			console.warn('[tts] Edge voice failed, using the Google voice:', e.message);
		}
	}
	try {
		const parts = await googleTTS.getAllAudioBase64(text, { lang: 'en', host: voice.host, splitPunct: ',.?!;:' });
		return Buffer.concat(parts.map(p => Buffer.from(p.base64, 'base64')));
	} catch (e) {
		console.warn('[tts] google translate:', e.message);
		return null;
	}
}

function waitIdle(player) {
	return new Promise(resolve => {
		const done = () => { player.off(AudioPlayerStatus.Idle, done); player.off('error', done); resolve(); };
		player.on(AudioPlayerStatus.Idle, done);
		player.on('error', done);
	});
}

// ---------- voice channel changes ----------

function humansIn(s) {
	const vc = s.guild.channels.cache.get(s.voiceChannelId);
	return vc ? [...vc.members.values()].filter(m => !m.user.bot) : [];
}

function onVoiceStateUpdate(oldState, newState) {
	const s = sessions.get(newState.guild.id);
	if (!s) return;
	const botId = newState.client.user.id;

	if (newState.id === botId) {
		if (!newState.channelId) return leave(s.guild.id, 'I was disconnected');
		if (newState.channelId !== s.voiceChannelId) s.voiceChannelId = newState.channelId; // someone moved the bot
	} else if (oldState.channelId !== s.voiceChannelId && newState.channelId !== s.voiceChannelId) {
		return; // not our call
	}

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

// The public "join the call" message. Pass endReason to show it as ended.
function buildPanel(s, endReason) {
	const vc = s.guild.channels.cache.get(s.voiceChannelId);
	const embed = new EmbedBuilder().setTimestamp();
	if (endReason) {
		embed.setColor('Grey')
			.setTitle('📴 Call ended')
			.setDescription(`TTS in **${vc?.name ?? 'the voice channel'}** has stopped (${endReason}).`)
			.addFields(
				{ name: 'Started by', value: `<@${s.startedBy}>`, inline: true },
				{ name: 'Lasted', value: duration(Date.now() - s.startedAt), inline: true },
			);
		return { embeds: [embed], components: [] };
	}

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

// The private control panel for whoever ran /join.
function buildControls(member) {
	const { key, voice, reason } = voices.resolve(member);
	const embed = new EmbedBuilder()
		.setColor('LuminousVividPink')
		.setTitle('🎛️ TTS controls')
		.setDescription([
			'`/leave` stop TTS and leave the call',
			'`/skip` skip the message being read',
			'`/voice <voice> [user]` change your voice (Manage Server can set other people\'s)',
			'`/voices` list every voice and see which one you have',
			'',
			'Or pick a voice from the dropdown below.',
		].join('\n'))
		.addFields({ name: 'Your voice', value: `${voice.emoji} **${voice.title}** (${reason})` });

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
		new ButtonBuilder().setCustomId('tts:leave').setStyle(ButtonStyle.Danger).setLabel('Leave').setEmoji('👋'),
	);
	return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu), buttons] };
}

module.exports = { get, join, leave, skip, checkInCall, onMessage, onVoiceStateUpdate, cleanText, synthesize, buildPanel, buildControls };
