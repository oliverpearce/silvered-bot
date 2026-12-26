const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const tts = require('../../lib/tts');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('skip')
		.setDescription('Skip the TTS message being read right now'),
	async execute(interaction) {
		if (!interaction.inGuild()) {
			return interaction.reply({ content: 'This only works in a server.', flags: MessageFlags.Ephemeral });
		}
		const { error } = tts.checkInCall(interaction.member);
		if (error) return interaction.reply({ content: error, flags: MessageFlags.Ephemeral });
		const skipped = tts.skip(interaction.guildId);
		await interaction.reply({ content: skipped ? '⏭️ Skipped.' : 'Nothing is being read right now.', flags: MessageFlags.Ephemeral });
	},
};
