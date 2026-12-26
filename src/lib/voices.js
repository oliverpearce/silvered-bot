// TTS voice profiles, and working out which voice each person gets.
const storage = require('./storage');

// edge: a free Microsoft Edge "Read Aloud" neural voice (no key or account needed).
// host: the free Google Translate voice for that accent, used as a fallback if Edge fails (female only).
// Add a voice by adding a line here. Discord's dropdown fits up to 25.
const PRESETS = {
	us: { label: 'American', gender: 'Female', name: 'Ava', emoji: '🇺🇸', edge: 'en-US-AvaNeural', host: 'https://translate.google.com' },
	usm: { label: 'American', gender: 'Male', name: 'Andrew', emoji: '🇺🇸', edge: 'en-US-AndrewNeural', host: 'https://translate.google.com' },
	uk: { label: 'English', gender: 'Female', name: 'Hollie', emoji: '🇬🇧', edge: 'en-GB-HollieNeural', host: 'https://translate.google.co.uk' },
	ukm: { label: 'English', gender: 'Male', name: 'Oliver', emoji: '🇬🇧', edge: 'en-GB-OliverNeural', host: 'https://translate.google.co.uk' },
	au: { label: 'Australian', gender: 'Female', name: 'Natasha', emoji: '🇦🇺', edge: 'en-AU-NatashaNeural', host: 'https://translate.google.com.au' },
	aum: { label: 'Australian', gender: 'Male', name: 'William', emoji: '🇦🇺', edge: 'en-AU-WilliamMultilingualNeural', host: 'https://translate.google.com.au' },
};
for (const v of Object.values(PRESETS)) v.title = `${v.name} (${v.label} ${v.gender.toLowerCase()})`;

const DEFAULT = 'us';

// Old tags that still get removed from nicknames (and pick this voice), so "kt | kyra" is still read as "kyra".
const ALIASES = { kt: DEFAULT };

// "uk | kyra" -> { tag: 'uk', name: 'kyra' }. Unknown tags are left in the name.
function parseNickname(displayName) {
	const m = /^\s*([^|]{1,12}?)\s*\|\s*(.+)$/.exec(displayName ?? '');
	const raw = m?.[1].toLowerCase();
	const tag = PRESETS[raw] ? raw : ALIASES[raw];
	if (tag) return { tag, name: m[2].trim() };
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

// Priority: saved /voice choice > nickname tag > default
function resolve(member) {
	const { tag, name } = parseNickname(member.displayName);
	const spokenName = (name || member.user.username).replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
	let key = DEFAULT;
	let reason = 'default voice';
	const saved = getUserVoice(member.guild.id, member.id);
	if (saved) { key = saved; reason = 'your saved choice'; }
	else if (tag && tag !== DEFAULT) { key = tag; reason = `the \`${tag} |\` tag in your nickname`; }
	return { key, voice: PRESETS[key], spokenName, reason };
}

// ffmpeg args that turn an mp3 (on stdin) into Discord's 48 kHz stereo PCM.
function ffmpegArgs() {
	return ['-analyzeduration', '0', '-loglevel', '0', '-f', 'mp3', '-i', '-', '-f', 's16le', '-ar', '48000', '-ac', '2'];
}

module.exports = { PRESETS, DEFAULT, parseNickname, getUserVoice, setUserVoice, resolve, ffmpegArgs };
