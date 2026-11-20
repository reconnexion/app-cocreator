const urlJoin = require('url-join');
const { PodActivitiesHandlerMixin } = require('@activitypods/app');
const { arrayOf } = require('@semapps/ldp');

module.exports = {
  name: 'conversation',
  mixins: [PodActivitiesHandlerMixin],
  dependencies: ['projects', 'notes'],
  activities: {
    invite: {
      match: { type: 'Announce', object: { type: 'pair:Project' } },
      async onEmit(ctx, activity, actorUri) {
        const projectUri = activity.object.id || activity.object['@id'];
        if (!projectUri.startsWith(urlJoin(actorUri, '/'))) return;
        const memberUris = arrayOf(activity.to);
        await ctx.call('projects.addMembers', { projectUri, memberUris, actorUri });

        // Sent directly to the recipients, in case they haven't installed the app yet
        for (const recipientUri of memberUris) {
          await ctx.call('pod-notifications.send', {
            template: {
              title: {
                en: `{{{emitterProfile.vcard:given-name}}} invites you to the project "{{{activity.object.pair:label}}}"`,
                fr: `{{{emitterProfile.vcard:given-name}}} vous invite au projet "{{{activity.object.pair:label}}}"`
              },
              actions: [
                {
                  caption: { en: 'View', fr: 'Voir' },
                  link: '/projects/show/{{encodeUri activity.object.id}}'
                }
              ]
            },
            activity,
            context: projectUri,
            recipientUri
          });
        }
      }
    },
    postMessage: {
      match: { type: 'Create', object: { type: 'Note' } },
      // Messages of the project's creator are already stored in the right Pod
      async onEmit(ctx, activity, actorUri) {
        const note = activity.object;
        // Copies of the other members' messages are handled on reception
        if (note.attributedTo !== actorUri) return;
        const project = await this.getProject(ctx, note, actorUri);
        if (!project) return;
        await this.addToConversation(ctx, note.id, project, actorUri);
        await this.callAgentIfMentioned(ctx, note, note.id, project, actorUri);
      },
      // Other members send their messages to the project's creator, like FEP-171b's conversation owner
      async onReceive(ctx, activity, actorUri) {
        const note = activity.object;
        const project = await this.getProject(ctx, note, actorUri);
        if (!project) return;

        if (note.attributedTo !== activity.actor || !(await this.isMember(ctx, activity.actor, project, actorUri))) {
          this.logger.warn(`Ignored message of ${activity.actor} about project ${project.id}`);
          return;
        }

        const messageUri = await ctx.call('notes.post', {
          resource: {
            type: 'Note',
            attributedTo: activity.actor,
            content: note.content,
            context: project.id,
            tag: note.tag,
            url: note.id,
            // The creator's Pod decides the order of the messages
            published: new Date().toISOString()
          },
          actorUri
        });
        await this.addToConversation(ctx, messageUri, project, actorUri);
        await this.callAgentIfMentioned(ctx, note, messageUri, project, actorUri);
      }
    }
  },
  actions: {
    async postAgentMessage(ctx) {
      const { projectUri, content, inReplyTo, actorUri } = ctx.params;
      const { body: project } = await ctx.call('pod-resources.get', { resourceUri: projectUri, actorUri });
      const app = await ctx.call('app.get');
      const messageUri = await ctx.call('notes.post', {
        resource: {
          type: 'Note',
          attributedTo: app.id,
          content,
          context: projectUri,
          inReplyTo,
          published: new Date().toISOString()
        },
        actorUri
      });
      await this.addToConversation(ctx, messageUri, project, actorUri);
      return messageUri;
    }
  },
  methods: {
    async getProject(ctx, note, actorUri) {
      if (!note.context?.startsWith?.(urlJoin(actorUri, '/'))) return false;
      const { ok, body: project } = await ctx.call('pod-resources.get', { resourceUri: note.context, actorUri });
      return ok && arrayOf(project.type || project['@type']).includes('pair:Project') && project;
    },
    async isMember(ctx, memberUri, project, actorUri) {
      if (!project['apods:announces']) return false;
      const members = await ctx.call('pod-collections.getItems', {
        collectionUri: project['apods:announces'],
        actorUri
      });
      return members.includes(memberUri);
    },
    async callAgentIfMentioned(ctx, note, messageUri, project, actorUri) {
      if (await ctx.call('agent.isMentioned', { tag: note.tag })) {
        await ctx.call('agent.request', { projectUri: project.id, messageUri, actorUri });
      }
    },
    async addToConversation(ctx, messageUri, project, actorUri) {
      await ctx.call('pod-permissions.add', {
        uri: messageUri,
        agentUri: await ctx.call('projects.getMembersGroupUri', { projectUri: project.id }),
        agentPredicate: 'acl:agentGroup',
        mode: 'acl:Read',
        actorUri
      });
      await ctx.call('pod-collections.add', {
        collectionUri: await ctx.call('projects.getCollectionUriFromResource', { resource: project }),
        itemUri: messageUri,
        actorUri
      });
    }
  }
};
