import { useTranslate } from '@refinedev/core';
import { Empty, Flex } from 'antd';

const NoProjectOpen = () => {
  const translate = useTranslate();
  return (
    <Flex justify="center" align="center" style={{ height: '100%' }}>
      <Empty description={translate('projects.none_open', 'Choose a project in the list')} />
    </Flex>
  );
};

export default NoProjectOpen;
