// Chat slang that TTS reads as full words. Each server can add its own or turn built-in ones off.
const storage = require('./storage');

const KEY = 'ttsSlang'; // { word: 'meaning', or false when a built-in word is turned off }
const MAX_WORDS = 100;
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;

const BUILT_IN = {
	afaik: 'as far as I know', afk: 'away from keyboard', atm: 'at the moment', bc: 'because', brb: 'be right back',
	btw: 'by the way', dw: "don't worry", fr: 'for real', ftw: 'for the win', g2g: 'got to go', gg: 'good game',
	gtg: 'got to go', hbu: 'how about you', idc: "I don't care", idk: "I don't know", ig: 'I guess', ik: 'I know',
	ikr: 'I know, right', ily: 'I love you', imo: 'in my opinion', irl: 'in real life', jk: 'just kidding',
	lmk: 'let me know', mb: 'my bad', ngl: 'not gonna lie', nvm: 'never mind', omg: 'oh my god', omw: 'on my way',
	pls: 'please', plz: 'please', rn: 'right now', tbh: 'to be honest', thx: 'thanks', tmr: 'tomorrow',
	ttyl: 'talk to you later', tysm: 'thank you so much', wdym: 'what do you mean', wyd: 'what are you doing', yw: "you're welcome",
};

const normalize = word => word.trim().toLowerCase().replace(/’/g, "'");
const custom = guildId => storage.get(guildId, KEY) ?? {};

function lookup(own, word) {
	if (Object.hasOwn(own, word)) return own[word] || null;
	return Object.hasOwn(BUILT_IN, word) ? BUILT_IN[word] : null;
}

function expand(guildId, text) {
	const own = custom(guildId);
	return text.replace(WORD, w => lookup(own, normalize(w)) ?? w);
}

/** Returns { error } or { word, meaning }. */
function add(guildId, rawWord, rawMeaning) {
	const word = normalize(rawWord);
	const meaning = rawMeaning.replace(/[<>*_~`|]/g, ' ').replace(/\s+/g, ' ').trim();
	if (word.length > 32 || word.replace(WORD, '') !== '') return { error: 'The slang has to be one word, with only letters and numbers.' };
	if (!meaning || meaning.length > 100) return { error: 'The meaning has to be 1 to 100 characters.' };
	const own = { ...custom(guildId) };
	if (!Object.hasOwn(own, word) && Object.keys(own).length >= MAX_WORDS) return { error: `This server already has ${MAX_WORDS} slang words. Remove one first.` };
	own[word] = meaning;
	storage.set(guildId, KEY, own);
	return { word, meaning };
}

/** Removes a server word, or turns a built-in one off. Returns false if the word isn't known. */
function remove(guildId, rawWord) {
	const word = normalize(rawWord);
	const own = { ...custom(guildId) };
	if (!lookup(own, word)) return false;
	if (Object.hasOwn(BUILT_IN, word)) own[word] = false;
	else delete own[word];
	storage.set(guildId, KEY, Object.keys(own).length ? own : null);
	return true;
}

/** { own: [[word, meaning]], builtIn: [[word, meaning]] }, leaving out anything turned off or replaced. */
function list(guildId) {
	const own = custom(guildId);
	return {
		own: Object.entries(own).filter(([, meaning]) => meaning),
		builtIn: Object.entries(BUILT_IN).filter(([word]) => !Object.hasOwn(own, word)),
	};
}

module.exports = { expand, add, remove, list };
