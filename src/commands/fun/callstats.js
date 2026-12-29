const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const callStats = require('../../lib/callStats');
const { duration, plural } = require('../../lib/tts');

const top = (rows, show) => rows.slice(0, 10).map(([id, p], i) => `**${i + 1}.** <@${id}> · ${show(p)}`).join('\n') || 'nobody yet';

module.exports = {
	data: new SlashCommandBuilder()
		.setName('callstats')
		.setDescription('Leaderboard for calls with TTS: most time, most messages and the longest call')
		.addUserOption(o => o.setName('user').setDescription('Show this person\'s totals instead of yours')),
	async execute(interaction) {
		if (!interaction.inGuild()) {
			return interaction.reply({ content: 'This only works in a server.', flags: MessageFlags.Ephemeral });
		}
		const stats = callStats.get(interaction.guildId);
		if (!stats.calls) {
			return interaction.reply({ content: 'No calls counted yet. Start one with `/join`, and it\'s added when it ends.', flags: MessageFlags.Ephemeral });
		}
		const user = interaction.options.getUser('user') ?? interaction.user;
		const byTime = callStats.ranking(stats, 'ms');
		const byMessages = callStats.ranking(stats, 'messages');
		const mine = stats.people[user.id];
		const place = rows => {
			const i = rows.findIndex(([id]) => id === user.id);
			return i < 0 ? '' : ` (#${i + 1})`;
		};
		const { longest } = stats;
		const embed = new EmbedBuilder()
			.setColor('LuminousVividPink')
			.setTitle('🏆 Call stats')
			.addFields(
				{ name: 'Most time in calls', value: top(byTime, p => duration(p.ms)), inline: true },
				{ name: 'Most messages read', value: top(byMessages, p => plural(p.messages, 'message')), inline: true },
				{ name: 'Longest call', value: `${duration(longest.ms)} in **${longest.channel}** (<t:${Math.floor(longest.at / 1000)}:D>)` },
				{
					name: user.displayName,
					value: mine
						? `${duration(mine.ms)}${place(byTime)} · ${plural(mine.messages, 'message')}${place(byMessages)} · ${plural(mine.calls, 'call')}`
						: 'Hasn\'t been in a call yet.',
				},
			)
			.setFooter({ text: `${plural(stats.calls, 'call')} counted. Only calls with TTS on count.` });
		await interaction.reply({ embeds: [embed] });
	},
};
