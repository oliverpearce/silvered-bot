// The bot's Discord status.
// By default it rotates through ROTATION below. A status set with /status set is saved in
// data/settings.json under "_bot": { status: { type, text, online, url } } and wins over the rotation.
const { ActivityType } = require('discord.js');
const storage = require('./storage');

const SCOPE = '_bot';
const KEY = 'status';

// The rotating status. Edit freely: each line is { type, text, online }.
//   type:   one of ACTIVITY_TYPES below (custom, listening, playing, watching, competing)
//   online: the status dot: 'online' (green), 'idle' (yellow), 'dnd' (red) or 'invisible'
// {relic} and {card} become the last relic / card someone looked up (the line is skipped until then).
const ROTATION = [
	{ type: 'custom', text: 'red is the colour of heroes', online: 'dnd' },
	{ type: 'custom', text: 'tinkering with {relic}', online: 'idle' },
	{ type: 'custom', text: 'staring at {card}', online: 'online' },
	{ type: 'custom', text: 'wishing for slep tiem', online: 'idle' },
	{ type: 'listening', text: 'you <3', online: 'online' },
];
const ROTATE_MS = 3 * 60 * 1000;

const ACTIVITY_TYPES = {
	listening: { label: 'Listening to', value: ActivityType.Listening },
	playing: { label: 'Playing', value: ActivityType.Playing },
	watching: { label: 'Watching', value: ActivityType.Watching },
	competing: { label: 'Competing in', value: ActivityType.Competing },
	streaming: { label: 'Streaming', value: ActivityType.Streaming },
	custom: { label: 'Custom', value: ActivityType.Custom },
};

const ONLINE_STATES = {
	online: 'Online',
	idle: 'Idle',
	dnd: 'Do Not Disturb',
	invisible: 'Invisible',
};

/** The status set by hand, or null when the status is rotating. */
function getStatus() {
	const saved = storage.get(SCOPE, KEY);
	if (!saved || !ACTIVITY_TYPES[saved.type] || !saved.text || !ONLINE_STATES[saved.online]) return null;
	return saved;
}

let step = 0;

/** The rotation line to show now, with {relic} / {card} filled in. */
function autoStatus() {
	const fill = { relic: storage.get(SCOPE, 'lastRelic'), card: storage.get(SCOPE, 'lastCard') };
	const lines = ROTATION
		.map(line => ({ ...line, text: line.text.replace(/\{(relic|card)\}/g, (m, k) => fill[k] ?? m) }))
		.filter(line => !/\{(relic|card)\}/.test(line.text));
	const line = lines.length ? lines[step % lines.length] : { type: 'listening', text: 'you <3' };
	return { ...line, online: ONLINE_STATES[line.online] ? line.online : 'online' };
}

function toPresence({ type, text, online, url }) {
	const value = ACTIVITY_TYPES[type].value;
	const activity = type === 'custom'
		? { type: value, name: 'Custom Status', state: text }
		: { type: value, name: text, ...(type === 'streaming' && url ? { url } : {}) };
	return { status: online, activities: [activity] };
}

function apply(client) {
	client.presence.set(toPresence(getStatus() ?? autoStatus()));
}

let timer = null;
/** Starts the rotation (once). */
function start(client) {
	if (timer) return;
	timer = setInterval(() => {
		step++;
		if (!getStatus()) apply(client);
	}, ROTATE_MS);
}

function setStatus(client, status) {
	storage.set(SCOPE, KEY, status);
	apply(client);
}

function resetStatus(client) {
	storage.set(SCOPE, KEY, null);
	apply(client);
}

/** Adds 1 to a saved counter (e.g. "lookups", "commandsRun"). */
function count(key) {
	storage.set(SCOPE, key, (storage.get(SCOPE, key) ?? 0) + 1);
}

function getCount(key) {
	return storage.get(SCOPE, key) ?? 0;
}

/** Remembers the last relic or card looked up, for the rotation. kind is 'relic' or 'card'. */
function noteLookup(kind, name) {
	storage.set(SCOPE, kind === 'relic' ? 'lastRelic' : 'lastCard', name);
	count('lookups');
}

function describeOne({ type, text, online }) {
	const activity = type === 'custom' ? text : `${ACTIVITY_TYPES[type].label} ${text}`;
	return `**${activity}** (${ONLINE_STATES[online]})`;
}

/** Pass a status, or null for the rotation. */
function describe(status) {
	return status ? describeOne(status) : `**Rotating** (currently: ${describeOne(autoStatus())})`;
}

module.exports = {
	ACTIVITY_TYPES, ONLINE_STATES, ROTATION,
	getStatus, autoStatus, toPresence, apply, start, setStatus, resetStatus,
	count, getCount, noteLookup, describe,
};
