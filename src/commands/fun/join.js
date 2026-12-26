const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits, ChannelType } = require('discord.js');
const tts = require('../../lib/tts');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('join')
		.setDescription('Join your voice call and read this channel\'s messages out loud'),
	async execute(interaction) {
		if (!interaction.inGuild()) {
			return interaction.reply({ content: 'This only works in a server.', flags: MessageFlags.Ephemeral });
		}
		const member = interaction.member;
		const vc = member.voice?.channel;
		if (!vc) {
			return interaction.reply({ content: 'Join a voice channel first, then use `/join`.', flags: MessageFlags.Ephemeral });
		}

		const existing = tts.get(interaction.guildId);
		if (existing) {
			if (existing.voiceChannelId === vc.id) {
				return interaction.reply({
					content: `I'm already here, reading <#${existing.textChannelId}>.`,
					...tts.buildControls(member),
					flags: MessageFlags.Ephemeral,
				});
			}
			return interaction.reply({
				content: `I'm already in <#${existing.voiceChannelId}>. Use \`/leave\` there first.`,
				flags: MessageFlags.Ephemeral,
			});
		}

		const perms = vc.permissionsFor(interaction.guild.members.me);
		const missing = [];
		if (!perms?.has(PermissionFlagsBits.Connect)) missing.push('Connect');
		if (!perms?.has(PermissionFlagsBits.Speak) && vc.type !== ChannelType.GuildStageVoice) missing.push('Speak');
		if (missing.length) {
			return interaction.reply({ content: `I need **${missing.join('** and **')}** in <#${vc.id}>.`, flags: MessageFlags.Ephemeral });
		}
		if (vc.full && !perms.has(PermissionFlagsBits.MoveMembers)) {
			return interaction.reply({ content: `<#${vc.id}> is full.`, flags: MessageFlags.Ephemeral });
		}

		await interaction.deferReply();
		let session;
		try {
			session = await tts.join({ guild: interaction.guild, voiceChannel: vc, textChannel: interaction.channel, startedBy: member });
		} catch (e) {
			console.warn('[tts] join:', e.message);
			return interaction.editReply({ content: `Couldn't join <#${vc.id}>: ${e.message}` });
		}
		session.panelMsg = await interaction.editReply(tts.buildPanel(session));
		await interaction.followUp({ ...tts.buildControls(member), flags: MessageFlags.Ephemeral });
	},
};
