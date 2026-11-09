import type { ReactNode } from 'react';
import { useGetIdentity, useLogout, useParsed, useTranslate } from '@refinedev/core';
import { BackgroundChecks } from '@activitypods/refine-antd';
import type { Identity } from '@activitypods/refine-providers';
import { Avatar, Dropdown, Layout as AntdLayout, Typography, theme } from 'antd';
import { LogoutOutlined, UserOutlined } from '@ant-design/icons';
import { APP_NAME } from './config/env';
import { HEADER_HEIGHT, SIDEBAR_WIDTH } from './config/layout';
import useIsMobile from './hooks/useIsMobile';
import ProjectList from './resources/projects/ProjectList';

const UserMenu = ({ identity }: { identity?: Identity }) => {
  const translate = useTranslate();
  const { mutate: logout } = useLogout();
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          { key: 'name', label: identity?.name, disabled: true },
          { type: 'divider' },
          {
            key: 'logout',
            label: translate('buttons.logout', 'Logout'),
            icon: <LogoutOutlined />,
            onClick: () => logout()
          }
        ]
      }}
    >
      <Avatar
        src={identity?.avatar}
        icon={!identity?.avatar && <UserOutlined />}
        style={{ cursor: 'pointer', border: '1px solid rgba(255,255,255,0.5)' }}
      />
    </Dropdown>
  );
};

const Layout = ({ children }: { children: ReactNode }) => {
  const { token } = theme.useToken();
  const { data: identity } = useGetIdentity<Identity>();
  const { id } = useParsed();
  const isMobile = useIsMobile();
  const openProjectId = id ? String(id) : undefined;
  const listeningTo = [identity?.webIdData?.inbox, identity?.webIdData?.outbox].filter(Boolean);

  const sidebar = (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100dvh', background: token.colorBgContainer }}>
      <div
        style={{
          flex: `0 0 ${HEADER_HEIGHT}px`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '0 16px',
          background: token.colorPrimary
        }}
      >
        <Typography.Text strong ellipsis style={{ color: '#fff', fontSize: 20 }}>
          {APP_NAME}
        </Typography.Text>
        <UserMenu identity={identity} />
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 8px' }}>
        <ProjectList openProjectId={openProjectId} />
      </div>
    </div>
  );

  const content = (
    <AntdLayout.Content style={{ height: '100dvh', overflow: 'hidden', background: token.colorBgLayout }}>
      {children}
    </AntdLayout.Content>
  );

  return (
    // Redirects to the consent screen if the app's access needs changed
    <BackgroundChecks listeningTo={listeningTo}>
      <AntdLayout style={{ height: '100dvh' }}>
        {isMobile ? (
          <>
            {/* Kept mounted to go on counting unread messages */}
            <div style={{ display: openProjectId ? 'none' : 'block', width: '100%' }}>{sidebar}</div>
            {openProjectId && content}
          </>
        ) : (
          <>
            <AntdLayout.Sider
              width={SIDEBAR_WIDTH}
              theme="light"
              style={{ borderRight: `1px solid ${token.colorBorderSecondary}` }}
            >
              {sidebar}
            </AntdLayout.Sider>
            {content}
          </>
        )}
      </AntdLayout>
    </BackgroundChecks>
  );
};

export default Layout;
