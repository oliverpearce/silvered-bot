const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const voices = require('../../lib/voices');
const tts = require('../../lib/tts');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('voices')
		.setDescription('List the TTS voices and see which one you have'),
	async execute(interaction) {
		const list = Object.entries(voices.PRESETS)
			.map(([tag, v]) => `${v.emoji} **${v.title}** · tag \`${tag} |\`${tag === voices.DEFAULT ? ' (default)' : ''}`)
			.join('\n');
		const embed = new EmbedBuilder()
			.setColor('LuminousVividPink')
			.setTitle('🗣️ TTS voices')
			.setDescription(`${list}\n\nPick one with \`/voice\` or the dropdown from \`/join\`, or put its tag in front of your nickname (like \`uk | kyra\`). Use the menu below to hear one first.`);
		if (interaction.inGuild()) {
			const { voice, reason } = voices.resolve(interaction.member);
			embed.addFields({ name: 'Your voice', value: `${voice.emoji} **${voice.title}** (${reason})\n${voices.describeTuning(voice)}` });
		}
		await interaction.reply({ embeds: [embed], components: [tts.previewMenuRow()], flags: MessageFlags.Ephemeral });
	},
};
