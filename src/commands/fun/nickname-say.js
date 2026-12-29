const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const voices = require('../../lib/voices');
const tts = require('../../lib/tts');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('nickname-say')
		.setDescription('Set how TTS pronounces your name, in every server')
		.addStringOption(o => o.setName('name').setDescription('Spell it how it sounds, like kai-ra. Leave empty to go back to your nickname').setMaxLength(32)),
	async execute(interaction) {
		const raw = interaction.options.getString('name');
		if (!raw) {
			voices.setUserName(interaction.user.id, null);
			return interaction.reply({ content: 'TTS will say your nickname again.', flags: MessageFlags.Ephemeral });
		}
		const name = voices.cleanName(raw);
		if (!/[\p{L}\p{N}]/u.test(name)) {
			return interaction.reply({ content: 'That name needs at least one letter or number.', flags: MessageFlags.Ephemeral });
		}
		voices.setUserName(interaction.user.id, name);
		await interaction.reply({
			content: `TTS will call you **${name}** in every server.`,
			components: [tts.previewButtonRow()],
			allowedMentions: { parse: [] },
			flags: MessageFlags.Ephemeral,
		});
	},
};
