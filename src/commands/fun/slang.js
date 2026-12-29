const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const slang = require('../../lib/slang');

// Fits as many entries as Discord allows in one field.
function fit(entries, format, separator) {
	let text = '';
	for (const [i, entry] of entries.entries()) {
		const next = (text ? separator : '') + format(entry);
		if (text.length + next.length > 980) return `${text}\nand ${entries.length - i} more`;
		text += next;
	}
	return text || 'none';
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('slang')
		.setDescription('Words TTS reads out in full, like brb')
		.addSubcommand(c => c.setName('add').setDescription('Add or change a word for this server')
			.addStringOption(o => o.setName('word').setDescription('The slang, like brb').setRequired(true).setMaxLength(32))
			.addStringOption(o => o.setName('meaning').setDescription('What TTS says instead, like be right back').setRequired(true).setMaxLength(100)))
		.addSubcommand(c => c.setName('remove').setDescription('Remove a word (also turns off built-in ones)')
			.addStringOption(o => o.setName('word').setDescription('The slang to remove').setRequired(true).setMaxLength(32)))
		.addSubcommand(c => c.setName('list').setDescription('Show every word TTS knows here')),
	async execute(interaction) {
		if (!interaction.inGuild()) {
			return interaction.reply({ content: 'This only works in a server.', flags: MessageFlags.Ephemeral });
		}
		const { guildId, options } = interaction;
		const sub = options.getSubcommand();
		// Anyone can edit the list, so changes are posted publicly to show who made them.
		if (sub === 'add') {
			const { error, word, meaning } = slang.add(guildId, options.getString('word'), options.getString('meaning'));
			if (error) return interaction.reply({ content: error, flags: MessageFlags.Ephemeral });
			return interaction.reply({ content: `TTS now reads **${word}** as "${meaning}".`, allowedMentions: { parse: [] } });
		}
		if (sub === 'remove') {
			const word = options.getString('word').trim();
			if (!slang.remove(guildId, word)) {
				return interaction.reply({ content: 'That word isn\'t on the list. See `/slang list`.', flags: MessageFlags.Ephemeral });
			}
			return interaction.reply({ content: `TTS now reads **${word.toLowerCase()}** as it's written.`, allowedMentions: { parse: [] } });
		}
		const { own, builtIn } = slang.list(guildId);
		const embed = new EmbedBuilder()
			.setColor('LuminousVividPink')
			.setTitle('💬 TTS slang')
			.addFields(
				{ name: `This server's words (${own.length})`, value: fit(own, ([w, m]) => `**${w}** · ${m}`, '\n') },
				{ name: `Built in (${builtIn.length})`, value: fit(builtIn, ([w]) => `\`${w}\``, ' ') },
			)
			.setFooter({ text: 'Change them with /slang add and /slang remove' });
		await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
	},
};
