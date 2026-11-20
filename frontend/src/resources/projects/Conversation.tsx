import { useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useGetIdentity, useNotification, useTranslate } from '@refinedev/core';
import { useCollection, useOutbox } from '@activitypods/refine-hooks';
import { arrayOf, fetchWithSession } from '@activitypods/refine-providers';
import { Avatar, Button, Empty, Flex, Mentions, Spin, Typography, theme } from 'antd';
import { LoadingOutlined, RobotOutlined, SendOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { CLIENT_ID } from '../../config/env';
import { authProvider } from '../../config/providers';
import useActorProfile, { useActorProfiles } from '../../hooks/useActorProfile';
import useCollectionChannel from '../../hooks/useCollectionChannel';
import { getConversationUri, type Mention, type Message, type Project } from './types';

const LOAD_OLDER_THRESHOLD = 80;
// Same as the backend's timeout for a request to the agent
const AGENT_TIMEOUT = 10 * 60 * 1000;
const STICK_TO_BOTTOM_THRESHOLD = 120;

/** A message shown before the creator's Pod has added it to the conversation. */
type PendingMessage = Message & {
  /** Messages already in the conversation when it was sent: the one that shows up later with the
   *  same author and content, and isn't among these, is this message. */
  knownIds: string[];
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const findMentions = (text: string, candidates: Mention[]) =>
  candidates.filter(({ name }) => new RegExp(`(^|\\s)@${escapeRegExp(name)}(?=$|[\\s.,;:!?])`, 'i').test(text));

// Enter picks an option while they are shown, with the same rule as the Mentions component
const isPickingMention = (textarea: HTMLTextAreaElement, candidates: Mention[]) => {
  const before = textarea.value.slice(0, textarea.selectionStart);
  const index = before.lastIndexOf('@');
  if (index === -1) return false;
  const search = before.slice(index + 1).toLowerCase();
  return !/\s/.test(search) && candidates.some(({ name }) => name.toLowerCase().includes(search));
};

const mentionsAgent = (message: Message) =>
  arrayOf(message.tag).some((tag: Mention) => tag.type === 'Mention' && tag.href === CLIENT_ID);

const getReplyTarget = ({ inReplyTo }: Message) => (typeof inReplyTo === 'object' ? inReplyTo.id : inReplyTo);

const AgentThinking = () => {
  const translate = useTranslate();
  return (
    <Flex gap={8} align="center" data-testid="agent-thinking">
      <Avatar icon={<RobotOutlined />} style={{ flex: '0 0 auto' }} />
      <Typography.Text type="secondary" italic>
        <LoadingOutlined style={{ marginRight: 8 }} />
        {translate('conversation.agent_thinking', 'The agent is thinking…')}
      </Typography.Text>
    </Flex>
  );
};

const MessageContent = ({ message, identityUri }: { message: Message; identityUri?: string }) => {
  const { token } = theme.useToken();
  const mentions = arrayOf(message.tag).filter((tag: Mention) => tag.type === 'Mention' && tag.name);
  if (mentions.length === 0) return <>{message.content}</>;

  const names = mentions.map(({ name }: Mention) => name).sort((a: string, b: string) => b.length - a.length);
  const pattern = new RegExp(`(@(?:${names.map(escapeRegExp).join('|')}))`, 'i');
  return (
    <>
      {message.content.split(pattern).map((part, index): ReactNode => {
        const mention =
          index % 2 === 1 && mentions.find(({ name }: Mention) => `@${name}`.toLowerCase() === part.toLowerCase());
        if (!mention) return part;
        const isMe = mention.href === identityUri;
        return (
          <span
            key={index}
            style={{
              color: token.colorPrimary,
              fontWeight: 500,
              background: isMe ? token.colorPrimaryBg : undefined,
              borderRadius: 4
            }}
          >
            {part}
          </span>
        );
      })}
    </>
  );
};

const MessageItem = ({
  message,
  identityUri,
  isPending
}: {
  message: Message;
  identityUri?: string;
  isPending?: boolean;
}) => {
  const translate = useTranslate();
  // The app's actor speaks for the agent
  const isAgent = message.attributedTo === CLIENT_ID;
  const { data: profile } = useActorProfile(isAgent ? undefined : message.attributedTo);
  const name = isAgent ? translate('conversation.agent', 'Agent') : profile?.['vcard:given-name'];
  return (
    <Flex gap={8} align="start" data-testid="message" style={{ opacity: isPending ? 0.6 : 1 }}>
      {isAgent ? (
        <Avatar icon={<RobotOutlined />} style={{ flex: '0 0 auto' }} />
      ) : (
        <Avatar src={profile?.['vcard:photo']}>{name?.[0]?.toUpperCase()}</Avatar>
      )}
      <div style={{ minWidth: 0 }}>
        <Flex gap={8} align="baseline">
          <Typography.Text strong>{name}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {dayjs(message.published).format('lll')}
          </Typography.Text>
        </Flex>
        <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          <MessageContent message={message} identityUri={identityUri} />
        </div>
      </div>
    </Flex>
  );
};

const Conversation = ({ project, memberUris }: { project: Project; memberUris: string[] }) => {
  const translate = useTranslate();
  const { open: notify } = useNotification();
  const { data: identity } = useGetIdentity<{ id: string }>();
  const outbox = useOutbox();
  const conversationUri = getConversationUri(project);
  const collection = useCollection(conversationUri);
  const [content, setContent] = useState('');
  const [pending, setPending] = useState<PendingMessage[]>([]);

  const otherMemberUris = memberUris.filter(uri => uri !== identity?.id);
  const profiles = useActorProfiles(otherMemberUris);
  const agentName = translate('conversation.agent', 'Agent');
  const candidates: Mention[] = [
    { type: 'Mention', href: CLIENT_ID, name: agentName },
    ...otherMemberUris.flatMap((href, index): Mention[] => {
      const name = profiles[index]?.['vcard:given-name'];
      return name ? [{ type: 'Mention', href, name }] : [];
    })
  ];

  useCollectionChannel(conversationUri, {
    onAdd: async itemUri => {
      const { json: message } = await fetchWithSession(itemUri, {}, authProvider.getSession() ?? undefined);
      collection.addItem(message);
    },
    onReconnect: () => collection.refetch()
  });

  // The first pages hold the most recent messages
  const received: Message[] = useMemo(() => {
    const byId = new Map<string, Message>(collection.items.map((message: Message) => [message.id, message]));
    return [...byId.values()].sort((a, b) => a.published.localeCompare(b.published));
  }, [collection.items]);

  // A message goes through the creator's Pod before it reaches the conversation, so it is shown
  // right away, then swapped for the real one once it arrives
  const stillPending = useMemo(() => {
    const matched = new Set<string>();
    return pending.filter(message => {
      const arrived = received.find(
        ({ id, attributedTo, content }) =>
          !matched.has(id) &&
          !message.knownIds.includes(id) &&
          attributedTo === message.attributedTo &&
          content === message.content
      );
      if (arrived) matched.add(arrived.id);
      return !arrived;
    });
  }, [received, pending]);

  const messages = useMemo(() => [...received, ...stillPending], [received, stillPending]);

  const isAgentThinking = useMemo(() => {
    const answered = new Set(messages.filter(message => message.attributedTo === CLIENT_ID).map(getReplyTarget));
    return messages.some(
      message =>
        mentionsAgent(message) &&
        !answered.has(message.id) &&
        Date.now() - new Date(message.published).getTime() < AGENT_TIMEOUT
    );
  }, [messages]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const previousScrollHeight = useRef<number | undefined>(undefined);
  const isAtBottom = useRef(true);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (previousScrollHeight.current !== undefined) {
      // Older messages were added above: keep what the user is reading in place
      element.scrollTop += element.scrollHeight - previousScrollHeight.current;
      previousScrollHeight.current = undefined;
    } else if (isAtBottom.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [messages, isAgentThinking]);

  const onScroll = () => {
    const element = scrollRef.current!;
    isAtBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_TO_BOTTOM_THRESHOLD;
    if (element.scrollTop < LOAD_OLDER_THRESHOLD && collection.hasNextPage && !collection.isFetchingNextPage) {
      previousScrollHeight.current = element.scrollHeight;
      collection.fetchNextPage();
    }
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const text = content.trim();
    if (!text) return;

    const published = new Date().toISOString();
    const id = `pending:${published}`;
    const tag = findMentions(text, candidates);
    setPending(list => [
      ...list,
      {
        id,
        attributedTo: identity!.id,
        content: text,
        published,
        tag,
        knownIds: received.map(message => message.id)
      }
    ]);
    setContent('');
    isAtBottom.current = true;

    try {
      const creator = project['dc:creator'];
      await outbox.post({
        type: 'Create',
        actor: identity?.id,
        to: creator !== identity?.id ? creator : undefined,
        object: {
          type: 'Note',
          attributedTo: identity?.id,
          content: text,
          context: project.id,
          tag: tag.length > 0 ? tag : undefined,
          published
        }
      });
    } catch (e) {
      setPending(list => list.filter(message => message.id !== id));
      setContent(text);
      notify?.({ type: 'error', message: (e as Error).message });
    }
  };

  return (
    <Flex vertical style={{ flex: 1, minHeight: 0 }}>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        data-testid="messages"
        style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16, padding: 16 }}
      >
        {collection.isFetchingNextPage && <Spin style={{ alignSelf: 'center' }} />}
        {collection.isLoading && <Spin style={{ alignSelf: 'center' }} />}
        {collection.isSuccess && messages.length === 0 && (
          <Empty description={translate('conversation.empty', 'No message yet')} style={{ marginTop: 48 }} />
        )}
        {messages.map(message => (
          <MessageItem
            key={message.id}
            message={message}
            identityUri={identity?.id}
            isPending={stillPending.includes(message as PendingMessage)}
          />
        ))}
        {isAgentThinking && <AgentThinking />}
      </div>
      <form onSubmit={send} style={{ padding: '12px 16px' }}>
        <Flex gap={10} align="end">
          <Mentions
            value={content}
            onChange={setContent}
            options={candidates.map(({ href, name }) => ({ key: href, value: name, label: name }))}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !isPickingMention(e.currentTarget, candidates)) send(e);
            }}
            placeholder={translate('conversation.placeholder', 'Write a message')}
            autoSize={{ minRows: 1, maxRows: 6 }}
            style={{ borderRadius: 20, padding: '9px 16px' }}
          />
          <Button
            type="primary"
            shape="circle"
            size="large"
            htmlType="submit"
            icon={<SendOutlined />}
            aria-label={translate('conversation.send', 'Send')}
            style={{ flex: '0 0 auto', width: 42, height: 42 }}
          />
        </Flex>
      </form>
    </Flex>
  );
};

export default Conversation;
