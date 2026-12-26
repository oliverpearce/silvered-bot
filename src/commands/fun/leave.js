const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const tts = require('../../lib/tts');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('leave')
		.setDescription('Stop TTS and leave the voice call'),
	async execute(interaction) {
		if (!interaction.inGuild()) {
			return interaction.reply({ content: 'This only works in a server.', flags: MessageFlags.Ephemeral });
		}
		const { error } = tts.checkInCall(interaction.member);
		if (error) return interaction.reply({ content: error, flags: MessageFlags.Ephemeral });
		tts.leave(interaction.guildId, `${interaction.member.displayName} used /leave`);
		await interaction.reply({ content: '👋 Left the call.', flags: MessageFlags.Ephemeral });
	},
};
