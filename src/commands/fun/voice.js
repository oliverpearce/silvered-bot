const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const voices = require('../../lib/voices');
const tts = require('../../lib/tts');

const choices = [
	...Object.entries(voices.PRESETS).map(([tag, v]) => ({ name: v.title, value: tag })),
	{ name: 'Reset (use nickname tag or default)', value: 'reset' },
];
const levels = table => Object.entries(table).map(([value, { label }]) => ({ name: label, value }));

const PREVIEW_COOLDOWN_MS = 3_000;
const lastPreview = new Map(); // userId -> time

// Works in DMs too, where there's no server member.
const asMember = interaction => (interaction.inGuild()
	? interaction.member
	: { id: interaction.user.id, displayName: interaction.user.displayName, user: interaction.user, guild: { id: null } });

// Saves the voice and returns the confirmation text.
function setVoice(userId, tag) {
	const key = tag === 'reset' ? null : tag;
	voices.setUserVoice(userId, key);
	const v = voices.PRESETS[key];
	return v
		? `Your voice is now ${v.emoji} **${v.title}** in every server.`
		: 'Your voice was reset in every server. It now comes from your nickname tag, or the default.';
}

// Sends a private clip. key = null previews the voice they have now.
async function preview(interaction, key) {
	const { id } = interaction.user;
	if (Date.now() - (lastPreview.get(id) ?? 0) < PREVIEW_COOLDOWN_MS) {
		return interaction.reply({ content: 'Give it a couple of seconds before the next preview.', flags: MessageFlags.Ephemeral });
	}
	lastPreview.set(id, Date.now());
	await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	const { voice: current, spokenName } = voices.resolve(asMember(interaction));
	const voice = { ...current, ...voices.PRESETS[key] };
	const mp3 = await tts.synthesize(`${spokenName} says hello! This is how I sound.`, voice);
	if (!mp3) return interaction.editReply({ content: 'The voice service isn\'t answering right now. Try again in a minute.' });
	await interaction.editReply({
		content: `${voice.emoji} **${voice.title}** · ${voices.describeTuning(voice)}`,
		files: [{ attachment: mp3, name: `${voice.name.toLowerCase()}.mp3` }],
	});
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('voice')
		.setDescription('Change your TTS voice, speed or pitch (it follows you to every server)')
		.addStringOption(o => o.setName('voice').setDescription('Which voice').addChoices(...choices))
		.addStringOption(o => o.setName('speed').setDescription('How fast you talk').addChoices(...levels(voices.SPEEDS)))
		.addStringOption(o => o.setName('pitch').setDescription('How high or low you sound').addChoices(...levels(voices.PITCHES))),
	async execute(interaction) {
		const tag = interaction.options.getString('voice');
		const speed = interaction.options.getString('speed');
		const pitch = interaction.options.getString('pitch');
		const lines = [];
		if (tag) lines.push(setVoice(interaction.user.id, tag));
		if (speed || pitch) voices.setUserTuning(interaction.user.id, { ...(speed && { speed }), ...(pitch && { pitch }) });
		const { voice } = voices.resolve(asMember(interaction));
		if (!tag) lines.push(`Your voice: ${voice.emoji} **${voice.title}**`);
		lines.push(`Speed and pitch: ${voices.describeTuning(voice)}`);
		await interaction.reply({ content: lines.join('\n'), components: [tts.previewButtonRow()], flags: MessageFlags.Ephemeral });
	},

	// The tts: buttons and menus on the /join control panel, /queue, /voice and /voices.
	async handleComponent(interaction) {
		const action = interaction.customId.slice('tts:'.length);
		if (action === 'voice' && interaction.isStringSelectMenu()) {
			const msg = setVoice(interaction.user.id, interaction.values[0]);
			return interaction.reply({ content: msg, components: [tts.previewButtonRow()], flags: MessageFlags.Ephemeral });
		}
		if (action === 'hear') return preview(interaction, interaction.values[0]);
		if (action === 'preview') return preview(interaction, null);

		const { error, s } = tts.checkInCall(interaction.member);
		if (error) return interaction.reply({ content: error, flags: MessageFlags.Ephemeral });
		if (action === 'leave') {
			tts.leave(interaction.guildId, `${interaction.member.displayName} pressed Leave`);
			return interaction.reply({ content: '👋 Left the call.', flags: MessageFlags.Ephemeral });
		}
		if (action === 'skip') {
			const skipped = tts.skip(interaction.guildId);
			return interaction.reply({ content: skipped ? '⏭️ Skipped.' : 'Nothing is being read right now.', flags: MessageFlags.Ephemeral });
		}
		if (action === 'queue') return interaction.reply({ ...tts.buildQueue(s), flags: MessageFlags.Ephemeral });
		if (action === 'drop') tts.dropQueued(s, interaction.values);
		if (action === 'clear') tts.dropQueued(s);
		if (['drop', 'clear', 'refresh'].includes(action)) return interaction.update(tts.buildQueue(s));
	},
};
