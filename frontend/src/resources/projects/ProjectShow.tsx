import { useState } from 'react';
import { useGetIdentity, useParsed, useShow, useTranslate } from '@refinedev/core';
import { Avatar, Button, Flex, Spin, Tooltip, Typography, theme } from 'antd';
import { ArrowLeftOutlined, UserAddOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router';
import { HEADER_HEIGHT } from '../../config/layout';
import useActorProfile from '../../hooks/useActorProfile';
import useIsMobile from '../../hooks/useIsMobile';
import Conversation from './Conversation';
import InviteDialog from './InviteDialog';
import { getConversationUri, getMemberUris, type Project } from './types';

const Member = ({ actorUri }: { actorUri: string }) => {
  const { data: profile } = useActorProfile(actorUri);
  const name = profile?.['vcard:given-name'];
  return (
    <Tooltip title={name}>
      <Avatar src={profile?.['vcard:photo']}>{name?.[0]?.toUpperCase()}</Avatar>
    </Tooltip>
  );
};

const ProjectPage = ({ id }: { id: string }) => {
  const translate = useTranslate();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { data: identity } = useGetIdentity<{ id: string }>();
  const [isInviting, setIsInviting] = useState(false);
  const { query } = useShow<Project>({
    resource: 'projects',
    id,
    liveMode: 'off',
    queryOptions: {
      // The backend attaches the conversation just after the project is created, and adds new members
      refetchInterval: ({ state }) => (state.data && !getConversationUri(state.data.data) ? 1000 : 30000)
    }
  });
  const project = query.data?.data;
  const isCreator = !!project && project['dc:creator'] === identity?.id;
  // The backend adds the invited members to the project asynchronously
  const [invitedUris, setInvitedUris] = useState<string[]>([]);
  const memberUris = [
    ...new Set([...(project ? [project['dc:creator']] : []), ...getMemberUris(project), ...invitedUris])
  ];

  return (
    <Flex vertical style={{ height: '100%', background: token.colorBgContainer }}>
      <Flex
        align="center"
        gap={8}
        style={{
          flex: `0 0 ${HEADER_HEIGHT}px`,
          padding: isMobile ? '0 12px' : '0 24px',
          background: token.colorBgContainer,
          borderBottom: `1px solid ${token.colorBorderSecondary}`
        }}
      >
        {isMobile && (
          <Button
            type="text"
            icon={<ArrowLeftOutlined />}
            onClick={() => navigate('/projects')}
            aria-label={translate('projects.back', 'Back')}
          />
        )}
        <Typography.Title level={4} ellipsis style={{ flex: 1, minWidth: 0, margin: 0 }}>
          {project?.['pair:label']}
        </Typography.Title>
        {project && (
          <Flex gap={12} align="center">
            <Avatar.Group max={{ count: isMobile ? 2 : 5 }}>
              {memberUris.map(actorUri => (
                <Member key={actorUri} actorUri={actorUri} />
              ))}
            </Avatar.Group>
            {isCreator && (
              <Button
                icon={<UserAddOutlined />}
                onClick={() => setIsInviting(true)}
                aria-label={translate('projects.invite', 'Invite')}
              >
                {!isMobile && translate('projects.invite', 'Invite')}
              </Button>
            )}
          </Flex>
        )}
      </Flex>
      {project && getConversationUri(project) ? (
        <Conversation project={project} memberUris={memberUris} />
      ) : (
        <Spin style={{ marginTop: 48 }} />
      )}
      {project && isInviting && (
        <InviteDialog
          project={project}
          memberUris={memberUris}
          onClose={() => setIsInviting(false)}
          onInvited={actorUris => setInvitedUris([...invitedUris, ...actorUris])}
        />
      )}
    </Flex>
  );
};

// Starts afresh when another project is opened
const ProjectShow = () => {
  const { id } = useParsed();
  return id ? <ProjectPage key={id} id={String(id)} /> : null;
};

export default ProjectShow;
