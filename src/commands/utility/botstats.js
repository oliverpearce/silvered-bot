const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, version: djsVersion } = require('discord.js');
const os = require('node:os');
const presence = require('../../lib/presence');

const mb = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const num = n => n.toLocaleString('en-US');

function duration(ms) {
	let s = Math.floor(ms / 1000);
	const d = Math.floor(s / 86400); s %= 86400;
	const h = Math.floor(s / 3600); s %= 3600;
	const m = Math.floor(s / 60); s %= 60;
	return `${d}d ${h}h ${m}m ${s}s`;
}

function currentStatus() {
	const s = presence.getStatus() ?? presence.autoStatus();
	return s.type === 'custom' ? s.text : `${presence.ACTIVITY_TYPES[s.type].label} ${s.text}`;
}

module.exports = {
	data: new SlashCommandBuilder()
		.setName('botstats')
		.setDescription('Displays statistics relating to the bot'),
	async execute(interaction) {
		const client = interaction.client;
		const icon = client.user.displayAvatarURL();

		const sent = Date.now();
		await interaction.deferReply();
		const roundTrip = Date.now() - sent;

		const guilds = client.guilds.cache;
		const members = guilds.reduce((a, g) => a + (g.memberCount ?? 0), 0);
		const channels = client.channels.cache;
		const text = channels.filter(c => [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum].includes(c.type)).size;
		const voice = channels.filter(c => [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(c.type)).size;

		const mem = process.memoryUsage();
		const startedAt = Math.floor((Date.now() - client.uptime) / 1000);
		const wsPing = client.ws.ping >= 0 ? `${client.ws.ping} ms` : 'measuring...';

		const row = new ActionRowBuilder().addComponents(
			new ButtonBuilder()
				.setLabel('Bot Invite')
				.setStyle(ButtonStyle.Link)
				.setURL('https://discord.com/api/oauth2/authorize?client_id=731213329124818986&permissions=8&scope=bot'),
		);

		const embed = new EmbedBuilder()
			.setColor('LuminousVividPink')
			.setAuthor({ name: 'Silvered Bot', iconURL: icon })
			.setThumbnail(icon)
			.setFooter({ text: `Bot ID: ${client.user.id}` })
			.setTimestamp()
			.addFields(
				{ name: 'Reach', value: [
					`Servers: **${num(guilds.size)}**`,
					`Members: **${num(members)}**`,
					`Channels: **${num(text)}** text, **${num(voice)}** voice`,
					`Commands: **${client.commands.size}**`,
				].join('\n'), inline: true },
				{ name: 'Performance', value: [
					`WebSocket: **${wsPing}**`,
					`Round trip: **${roundTrip} ms**`,
					`Memory: **${mb(mem.rss)}** (heap ${mb(mem.heapUsed)})`,
					`CPU load: **${os.loadavg()[0].toFixed(2)}**`,
				].join('\n'), inline: true },
				{ name: 'Uptime', value: [
					`Online since <t:${startedAt}:F> (<t:${startedAt}:R>)`,
					`\`${duration(client.uptime)}\``,
				].join('\n') },
				{ name: 'Activity', value: [
					`Commands run: **${num(presence.getCount('commandsRun'))}**`,
					`Card and relic lookups: **${num(presence.getCount('lookups'))}**`,
					`Status: ${currentStatus()}`,
				].join('\n'), inline: true },
				{ name: 'System', value: [
					`Node.js: **${process.version}**`,
					`discord.js: **v${djsVersion}**`,
					`Platform: **${process.platform} ${process.arch}**`,
					`Creator: **silv3red**`,
				].join('\n'), inline: true },
			);

		await interaction.editReply({ embeds: [embed], components: [row] });
	},
};
