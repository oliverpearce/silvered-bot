const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const voices = require('../../lib/voices');
const tts = require('../../lib/tts');

const choices = [
	...Object.entries(voices.PRESETS).filter(([tag]) => tag !== 'default').map(([tag, v]) => ({ name: v.label, value: tag })),
	{ name: 'Reset (use nickname tag or default)', value: 'reset' },
];

// Saves the voice and returns the confirmation text.
function setVoice(guildId, target, tag, isSelf) {
	const key = tag === 'reset' || tag === 'default' ? null : tag;
	voices.setUserVoice(guildId, target.id, key);
	const who = isSelf ? 'Your' : `<@${target.id}>'s`;
	let msg = key
		? `${who} voice is now ${voices.PRESETS[key].emoji} **${voices.PRESETS[key].label}**.`
		: `${who} voice was reset. It now comes from the nickname tag, or the default.`;
	if (voices.isTetoUser(target.id) && key !== 'kt') msg += `\n(${isSelf ? 'You\'re' : 'They\'re'} on the always-Teto list, so Teto still wins.)`;
	return msg;
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('voice')
		.setDescription('Change your TTS voice (or someone else\'s, with Manage Server)')
		.addStringOption(o => o.setName('voice').setDescription('Which voice').setRequired(true).addChoices(...choices))
		.addUserOption(o => o.setName('user').setDescription('Set this person\'s voice instead (needs Manage Server)')),
	async execute(interaction) {
		if (!interaction.inGuild()) {
			return interaction.reply({ content: 'This only works in a server.', flags: MessageFlags.Ephemeral });
		}
		const target = interaction.options.getUser('user') ?? interaction.user;
		const isSelf = target.id === interaction.user.id;
		if (!isSelf && !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
			return interaction.reply({ content: 'You need **Manage Server** to change someone else\'s voice.', flags: MessageFlags.Ephemeral });
		}
		if (target.bot) return interaction.reply({ content: 'Bots don\'t get read out.', flags: MessageFlags.Ephemeral });
		const msg = setVoice(interaction.guildId, target, interaction.options.getString('voice'), isSelf);
		await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
	},

	// The tts: buttons and voice picker on the /join control panel.
	async handleComponent(interaction) {
		const action = interaction.customId.slice('tts:'.length);
		if (action === 'voice' && interaction.isStringSelectMenu()) {
			const msg = setVoice(interaction.guildId, interaction.user, interaction.values[0], true);
			return interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
		}
		const { error } = tts.checkInCall(interaction.member);
		if (error) return interaction.reply({ content: error, flags: MessageFlags.Ephemeral });
		if (action === 'leave') {
			tts.leave(interaction.guildId, `${interaction.member.displayName} pressed Leave`);
			return interaction.reply({ content: '👋 Left the call.', flags: MessageFlags.Ephemeral });
		}
		if (action === 'skip') {
			const skipped = tts.skip(interaction.guildId);
			return interaction.reply({ content: skipped ? '⏭️ Skipped.' : 'Nothing is being read right now.', flags: MessageFlags.Ephemeral });
		}
	},
};
