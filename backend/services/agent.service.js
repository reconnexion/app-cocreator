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
    async getRecentMessages(ctx, projectUri, actorUri) {
      const { body: project } = await ctx.call('pod-resources.get', { resourceUri: projectUri, actorUri });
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
    async getName(ctx, actorUri, appUri, creatorUri) {
      if (actorUri === appUri) return 'Agent';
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
    async buildPrompt(ctx, projectUri, messageUri, actorUri) {
      const app = await ctx.call('app.get');
      const messages = await this.getRecentMessages(ctx, projectUri, actorUri);
      const names = {};
      for (const { attributedTo } of messages) {
        if (!names[attributedTo]) {
          names[attributedTo] = await this.getName(ctx, attributedTo, app.id, actorUri).catch(() => attributedTo);
        }
      }
      const request = messages.find(message => message.id === messageUri);
      const transcript = messages.map(message => `${names[message.attributedTo]}: ${message.content}`).join('\n');
      return request
        ? `${transcript}\n\n${names[request.attributedTo]} te mentionne dans ce message : ${request.content}`
        : transcript;
    },
    async askOpenClaw(projectUri, prompt) {
      // Requests of a project share an OpenClaw session, so they are handled one after the other
      const sessionKey = `agent:cocreator:${crypto.createHash('sha256').update(projectUri).digest('hex').slice(0, 32)}`;
      const response = await fetch(urlJoin(CONFIG.OPENCLAW_URL, 'v1/chat/completions'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${CONFIG.OPENCLAW_TOKEN}`,
          'Content-Type': 'application/json',
          'x-openclaw-session-key': sessionKey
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
          const prompt = await this.buildPrompt(ctx, projectUri, messageUri, actorUri);
          content = await this.askOpenClaw(projectUri, prompt);
        } catch (e) {
          this.logger.error(`Agent request about ${messageUri} failed: ${e.message}`);
          content = ERROR_REPLY[CONFIG.APP_LANG] || ERROR_REPLY.en;
        }
        await ctx.call('conversation.postAgentMessage', { projectUri, content, inReplyTo: messageUri, actorUri });
      }
    }
  }
};
