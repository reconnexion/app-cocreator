import { useState } from 'react';
import { useCreate, useGetIdentity, useList, useNavigation, useNotification, useTranslate } from '@refinedev/core';
import { Badge, Button, Empty, Form, Input, Modal, Spin, Typography, theme } from 'antd';
import { NumberOutlined, PlusOutlined } from '@ant-design/icons';
import useCollectionChannel from '../../hooks/useCollectionChannel';
import useUnreadCounts from '../../hooks/useUnreadCounts';
import { getConversationUri, type Project } from './types';

type ItemProps = {
  project: Project;
  isOpen: boolean;
  isInvited: boolean;
  unread: number;
  onNewMessage: (projectId: string) => void;
};

const ProjectItem = ({ project, isOpen, isInvited, unread, onNewMessage }: ItemProps) => {
  const translate = useTranslate();
  const { token } = theme.useToken();
  const { show } = useNavigation();

  // The open project's conversation already listens to its collection
  useCollectionChannel(isOpen ? undefined : getConversationUri(project), {
    onAdd: () => onNewMessage(project.id),
    onReconnect: () => undefined
  });

  return (
    <div
      role="link"
      data-testid="project"
      onClick={() => show('projects', project.id)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 10px',
        borderRadius: token.borderRadius,
        cursor: 'pointer',
        background: isOpen ? token.colorPrimaryBg : 'transparent'
      }}
    >
      <NumberOutlined style={{ color: token.colorTextSecondary }} />
      <Typography.Text strong={unread > 0} ellipsis style={{ flex: 1, minWidth: 0 }}>
        {project['pair:label']}
      </Typography.Text>
      {isInvited && unread === 0 && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {translate('projects.invited', 'Invited')}
        </Typography.Text>
      )}
      <Badge count={unread} size="small" />
    </div>
  );
};

const ProjectList = ({ openProjectId }: { openProjectId?: string }) => {
  const translate = useTranslate();
  const { open: notify } = useNotification();
  const { show } = useNavigation();
  const { data: identity } = useGetIdentity<{ id: string }>();
  const { result, query } = useList<Project>({ resource: 'projects', pagination: { mode: 'off' } });
  const projects = [...result.data].sort((a, b) => a['pair:label'].localeCompare(b['pair:label']));
  const { mutateAsync: createProject } = useCreate<Project>();
  const { counts, increment } = useUnreadCounts(openProjectId);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const onCreate = async ({ name }: { name: string }) => {
    setIsSaving(true);
    try {
      const { data: project } = await createProject({
        resource: 'projects',
        values: { 'pair:label': name },
        successNotification: false
      });
      setIsDialogOpen(false);
      show('projects', project.id);
    } catch (e) {
      notify?.({ type: 'error', message: (e as Error).message });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Typography.Text type="secondary" strong style={{ display: 'block', padding: '0 10px 6px', fontSize: 12 }}>
        {translate('projects.title', 'Projects').toUpperCase()}
      </Typography.Text>
      {query.isLoading && <Spin style={{ display: 'block', margin: 16 }} />}
      {query.isSuccess && projects.length === 0 && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate('projects.empty', 'No project yet')} />
      )}
      {projects.map(project => (
        <ProjectItem
          key={project.id}
          project={project}
          isOpen={project.id === openProjectId}
          isInvited={project['dc:creator'] !== identity?.id}
          unread={counts[project.id] ?? 0}
          onNewMessage={increment}
        />
      ))}
      <Button
        type="text"
        icon={<PlusOutlined />}
        onClick={() => setIsDialogOpen(true)}
        style={{ marginTop: 4, width: '100%', justifyContent: 'flex-start', paddingInline: 10 }}
      >
        {translate('projects.create', 'New project')}
      </Button>
      <Modal
        title={translate('projects.create', 'New project')}
        open={isDialogOpen}
        onCancel={() => setIsDialogOpen(false)}
        okText={translate('projects.create_confirm', 'Create')}
        okButtonProps={{ htmlType: 'submit', form: 'create-project', loading: isSaving }}
        destroyOnHidden
      >
        <Form id="create-project" layout="vertical" onFinish={onCreate}>
          <Form.Item
            name="name"
            label={translate('projects.name', 'Name')}
            rules={[{ required: true, whitespace: true }]}
          >
            <Input autoFocus />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};

export default ProjectList;
