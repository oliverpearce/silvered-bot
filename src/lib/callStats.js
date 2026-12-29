// Per-server totals from TTS calls, for /callstats.
const storage = require('./storage');

const KEY = 'callStats'; // { calls, longest: { ms, at, channel }, people: { userId: { ms, messages, calls } } }

const get = guildId => ({ calls: 0, longest: null, people: {}, ...storage.get(guildId, KEY) });

/** Adds a finished call. people is the session's Map of userId -> { ms, messages }. */
function record(guildId, { ms, at, channel, people }) {
	const stats = get(guildId);
	stats.calls++;
	if (!stats.longest || ms > stats.longest.ms) stats.longest = { ms, at, channel };
	for (const [id, p] of people) {
		const total = stats.people[id] ?? { ms: 0, messages: 0, calls: 0 };
		stats.people[id] = { ms: total.ms + p.ms, messages: total.messages + p.messages, calls: total.calls + 1 };
	}
	storage.set(guildId, KEY, stats);
}

/** [[userId, totals]] from most to least. field is 'ms' or 'messages'. */
function ranking(stats, field) {
	return Object.entries(stats.people).filter(([, p]) => p[field] > 0).sort(([, a], [, b]) => b[field] - a[field]);
}

module.exports = { get, record, ranking };
