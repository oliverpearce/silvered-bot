const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const tts = require('../../lib/tts');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('queue')
		.setDescription('See the TTS messages waiting to be read, and pick ones to skip'),
	async execute(interaction) {
		if (!interaction.inGuild()) {
			return interaction.reply({ content: 'This only works in a server.', flags: MessageFlags.Ephemeral });
		}
		const { error, s } = tts.checkInCall(interaction.member);
		if (error) return interaction.reply({ content: error, flags: MessageFlags.Ephemeral });
		await interaction.reply({ ...tts.buildQueue(s), flags: MessageFlags.Ephemeral });
	},
};
