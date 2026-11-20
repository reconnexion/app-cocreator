const crypto = require('crypto');
const urlJoin = require('url-join');
const QueueMixin = require('moleculer-bull');
const { arrayOf } = require('@semapps/ldp');
const CONFIG = require('../config/config');

const CONTEXT_MESSAGES = 20;
const TIMEOUT = 10 * 60 * 1000;

const ERROR_REPLY = {
  en: "Sorry, I couldn't answer. Please try again in a moment.",
  fr: "Désolé, je n'ai pas pu répondre. Réessayez dans un instant."
};

module.exports = {
  name: 'agent',
  mixins: [QueueMixin(CONFIG.QUEUE_SERVICE_URL)],
  dependencies: ['app', 'conversation'],
  actions: {
    async isMentioned(ctx) {
      const { tag } = ctx.params;
      const app = await ctx.call('app.get');
      return arrayOf(tag).some(t => t.type === 'Mention' && t.href === app.id);
    },
    async request(ctx) {
      const { projectUri, messageUri, actorUri } = ctx.params;
      // A request may take minutes, and only one is handled at a time
      this.createJob('agentRequests', 'request', { projectUri, messageUri, actorUri }, { removeOnComplete: true });
    }
  },
  methods: {
    async getRecentMessages(ctx, project, actorUri) {
      const collectionUri = await ctx.call('projects.getCollectionUriFromResource', { resource: project });
      let { body: page } = await ctx.call('pod-resources.get', { resourceUri: collectionUri, actorUri });
      if (!page.orderedItems && page.first) {
        ({ body: page } = await ctx.call('pod-resources.get', { resourceUri: page.first, actorUri }));
      }
      // The first page holds the most recent messages
      return arrayOf(page.orderedItems)
        .filter(item => typeof item === 'object')
        .slice(0, CONTEXT_MESSAGES)
        .reverse();
    },
    // Earlier messages are already in the OpenClaw session
    getNewMessages(messages, appUri) {
      const lastReply = messages.findLast(message => message.attributedTo === appUri);
      if (!lastReply) return messages;
      const replyTarget = typeof lastReply.inReplyTo === 'object' ? lastReply.inReplyTo.id : lastReply.inReplyTo;
      const target = messages.find(message => message.id === replyTarget) || lastReply;
      return messages.filter(message => message.published > target.published && message.attributedTo !== appUri);
    },
    async getName(ctx, actorUri, creatorUri) {
      const { body: actor } = await ctx.call('pod-resources.get', { resourceUri: actorUri, actorUri: creatorUri });
      if (actor?.url) {
        const { ok, body: profile } = await ctx.call('pod-resources.get', {
          resourceUri: actor.url,
          actorUri: creatorUri
        });
        if (ok && profile['vcard:given-name']) return profile['vcard:given-name'];
      }
      return actor?.name || actor?.preferredUsername || actorUri;
    },
    async buildPrompt(ctx, project, messageUri, actorUri) {
      const app = await ctx.call('app.get');
      const messages = this.getNewMessages(await this.getRecentMessages(ctx, project, actorUri), app.id);
      const names = {};
      for (const { attributedTo } of messages) {
        if (!names[attributedTo]) {
          names[attributedTo] = await this.getName(ctx, attributedTo, actorUri).catch(() => attributedTo);
        }
      }
      const format = message => `${names[message.attributedTo]}: ${message.content}`;
      const request = messages.find(message => message.id === messageUri);
      const others = messages.filter(message => message !== request);
      return [
        others.length > 0 && `Messages échangés depuis ta dernière réponse :\n${others.map(format).join('\n')}`,
        request && `Message qui te mentionne :\n${format(request)}`
      ]
        .filter(Boolean)
        .join('\n\n');
    },
    // One OpenClaw session per project, named after it: requests are handled one after the other
    getSessionKey(project) {
      const slug = (project['pair:label'] || 'projet')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
      const hash = crypto.createHash('sha256').update(project.id).digest('hex').slice(0, 6);
      return `agent:cocreator:${slug}-${hash}`;
    },
    async askOpenClaw(project, prompt) {
      const response = await fetch(urlJoin(CONFIG.OPENCLAW_URL, 'v1/chat/completions'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${CONFIG.OPENCLAW_TOKEN}`,
          'Content-Type': 'application/json',
          'x-openclaw-session-key': this.getSessionKey(project)
        },
        body: JSON.stringify({ model: 'openclaw/cocreator', messages: [{ role: 'user', content: prompt }] }),
        signal: AbortSignal.timeout(TIMEOUT)
      });
      if (!response.ok) throw new Error(`OpenClaw returned ${response.status}: ${await response.text()}`);
      const { choices } = await response.json();
      const content = choices?.[0]?.message?.content?.trim();
      if (!content) throw new Error('OpenClaw returned an empty answer');
      return content;
    }
  },
  queues: {
    agentRequests: {
      name: 'request',
      async process(job) {
        const { projectUri, messageUri, actorUri } = job.data;
        const ctx = this.broker.ContextFactory.create(this.broker, null, {}, {});
        let content;
        try {
          const { body: project } = await ctx.call('pod-resources.get', { resourceUri: projectUri, actorUri });
          const prompt = await this.buildPrompt(ctx, project, messageUri, actorUri);
          content = await this.askOpenClaw(project, prompt);
        } catch (e) {
          this.logger.error(`Agent request about ${messageUri} failed: ${e.message}`);
          content = ERROR_REPLY[CONFIG.APP_LANG] || ERROR_REPLY.en;
        }
        await ctx.call('conversation.postAgentMessage', { projectUri, content, inReplyTo: messageUri, actorUri });
      }
    }
  }
};
