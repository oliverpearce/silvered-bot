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

// How each speed and pitch is sent to Edge. The Google fallback ignores them.
const SPEEDS = {
	'very-slow': { label: 'Very slow', value: '-40%' },
	slow: { label: 'Slow', value: '-20%' },
	normal: { label: 'Normal', value: '+0%' },
	fast: { label: 'Fast', value: '+25%' },
	'very-fast': { label: 'Very fast', value: '+50%' },
};
const PITCHES = {
	'very-low': { label: 'Very low', value: '-40Hz' },
	low: { label: 'Low', value: '-20Hz' },
	normal: { label: 'Normal', value: '+0Hz' },
	high: { label: 'High', value: '+25Hz' },
	'very-high': { label: 'Very high', value: '+50Hz' },
};

// Voice settings belong to the person, not the server, so they're saved under one bot-wide scope.
const SCOPE = '_users';
const KEY = 'ttsVoices';
const TUNING_KEY = 'ttsTuning'; // userId -> { speed, pitch }
const NAMES_KEY = 'ttsNames'; // userId -> how to say their name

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

// Falls back to the choice saved per server before voices became account-wide.
function getUserVoice(guildId, userId) {
	const tag = storage.get(SCOPE, KEY)?.[userId] ?? storage.get(guildId, KEY)?.[userId];
	return PRESETS[tag] ? tag : null;
}

// tag = null resets it. That's saved as 'none' so an old per-server choice can't come back.
function setUserVoice(userId, tag) {
	storage.set(SCOPE, KEY, { ...storage.get(SCOPE, KEY), [userId]: tag ?? 'none' });
}

function setUserTuning(userId, change) {
	const all = storage.get(SCOPE, TUNING_KEY) ?? {};
	storage.set(SCOPE, TUNING_KEY, { ...all, [userId]: { ...all[userId], ...change } });
}

const cleanName = name => name.replace(/[<>*_~`|]/g, ' ').replace(/\s+/g, ' ').trim();

// name = null goes back to the nickname
function setUserName(userId, name) {
	const all = { ...storage.get(SCOPE, NAMES_KEY) };
	if (name) all[userId] = name;
	else delete all[userId];
	storage.set(SCOPE, NAMES_KEY, all);
}

// Their /nickname-say name, or their nickname without the voice tag.
function spokenName(member) {
	const saved = storage.get(SCOPE, NAMES_KEY)?.[member.id];
	if (saved) return saved;
	const { name } = parseNickname(member.displayName);
	return (name || member.user.username).replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
}

const describeTuning = ({ speed, pitch }) => `${SPEEDS[speed].label} speed, ${PITCHES[pitch].label.toLowerCase()} pitch`;

// Priority: saved /voice choice > nickname tag > default
function resolve(member) {
	const { tag } = parseNickname(member.displayName);
	let key = DEFAULT;
	let reason = 'default voice';
	const saved = getUserVoice(member.guild.id, member.id);
	if (saved) { key = saved; reason = 'your saved choice'; }
	else if (tag && tag !== DEFAULT) { key = tag; reason = `the \`${tag} |\` tag in your nickname`; }
	const tuning = storage.get(SCOPE, TUNING_KEY)?.[member.id];
	const speed = SPEEDS[tuning?.speed] ? tuning.speed : 'normal';
	const pitch = PITCHES[tuning?.pitch] ? tuning.pitch : 'normal';
	const voice = { ...PRESETS[key], speed, pitch, rate: SPEEDS[speed].value, pitchShift: PITCHES[pitch].value };
	return { key, voice, spokenName: spokenName(member), reason };
}

// ffmpeg args that turn an mp3 (on stdin) into Discord's 48 kHz stereo PCM.
function ffmpegArgs() {
	return ['-analyzeduration', '0', '-loglevel', '0', '-f', 'mp3', '-i', '-', '-f', 's16le', '-ar', '48000', '-ac', '2'];
}

module.exports = {
	PRESETS, SPEEDS, PITCHES, DEFAULT, parseNickname, getUserVoice, setUserVoice, setUserTuning, setUserName,
	cleanName, spokenName, describeTuning, resolve, ffmpegArgs,
};
