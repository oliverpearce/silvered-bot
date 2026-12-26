// TTS voice presets, and working out which voice each person gets.
const storage = require('./storage');
const { ttsTetoUsers } = require('../config');

// pitch: 1 = normal, higher = squeakier. speed: 1 = normal.
// host picks Google's accent for English. Add a voice by adding a line here.
const PRESETS = {
	default: { label: 'Default', emoji: '🗣️', lang: 'en', host: 'https://translate.google.com', pitch: 1, speed: 1 },
	kt: { label: 'Kasane Teto', emoji: '🥖', lang: 'en', host: 'https://translate.google.com', pitch: 1.35, speed: 1.1 },
	us: { label: 'American', emoji: '🇺🇸', lang: 'en', host: 'https://translate.google.com', pitch: 1, speed: 1 },
	uk: { label: 'British', emoji: '🇬🇧', lang: 'en', host: 'https://translate.google.co.uk', pitch: 1, speed: 1 },
	au: { label: 'Aussie', emoji: '🇦🇺', lang: 'en', host: 'https://translate.google.com.au', pitch: 1, speed: 1 },
	in: { label: 'Indian', emoji: '🇮🇳', lang: 'en', host: 'https://translate.google.co.in', pitch: 1, speed: 1 },
	deep: { label: 'Deep', emoji: '🐻', lang: 'en', host: 'https://translate.google.com', pitch: 0.8, speed: 1 },
	chip: { label: 'Chipmunk', emoji: '🐿️', lang: 'en', host: 'https://translate.google.com', pitch: 1.7, speed: 1.3 },
};

// Tags people can put in their nickname, like "kt | kyra". "default" isn't one.
const TAGS = Object.keys(PRESETS).filter(t => t !== 'default');

// "kt | kyra" -> { tag: 'kt', name: 'kyra' }. Unknown tags are left in the name.
function parseNickname(displayName) {
	const m = /^\s*([^|]{1,12}?)\s*\|\s*(.+)$/.exec(displayName ?? '');
	if (m && TAGS.includes(m[1].toLowerCase())) return { tag: m[1].toLowerCase(), name: m[2].trim() };
	return { tag: null, name: (displayName ?? '').trim() };
}

function getUserVoice(guildId, userId) {
	const tag = storage.get(guildId, 'ttsVoices')?.[userId];
	return PRESETS[tag] ? tag : null;
}

// tag = null clears it
function setUserVoice(guildId, userId, tag) {
	const all = { ...(storage.get(guildId, 'ttsVoices') ?? {}) };
	if (tag) all[userId] = tag;
	else delete all[userId];
	storage.set(guildId, 'ttsVoices', Object.keys(all).length ? all : null);
}

const isTetoUser = userId => ttsTetoUsers.includes(userId);

// Priority: always-Teto list > /voice choice > nickname tag > default
function resolve(member) {
	const { tag, name } = parseNickname(member.displayName);
	const spokenName = (name || member.user.username).replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
	let key = 'default';
	let reason = 'default voice';
	const saved = getUserVoice(member.guild.id, member.id);
	if (isTetoUser(member.id)) { key = 'kt'; reason = 'always Teto (set by the bot owner)'; }
	else if (saved) { key = saved; reason = 'your /voice choice'; }
	else if (tag) { key = tag; reason = `the \`${tag} |\` tag in your nickname`; }
	return { key, voice: PRESETS[key], spokenName, reason };
}

// ffmpeg args that turn Google's 24 kHz mp3 (on stdin) into Discord's 48 kHz PCM, with pitch and speed applied.
function ffmpegArgs(voice) {
	const args = ['-analyzeduration', '0', '-loglevel', '0', '-f', 'mp3', '-i', '-'];
	if (voice.pitch !== 1 || voice.speed !== 1) {
		args.push('-af', `asetrate=24000*${voice.pitch},aresample=48000,atempo=${(voice.speed / voice.pitch).toFixed(4)}`);
	}
	args.push('-f', 's16le', '-ar', '48000', '-ac', '2');
	return args;
}

module.exports = { PRESETS, TAGS, parseNickname, getUserVoice, setUserVoice, isTetoUser, resolve, ffmpegArgs };
