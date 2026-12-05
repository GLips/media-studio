import { Button, Menu } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { useProjectStill, useProjectVideo } from '../controllers/use-project-video.ts';

/** Review a bound source from the project page, even before it has produced its first file. */
export function ProjectTuningLinks({ project }: { project: string }) {
  const video = useProjectVideo(project), still = useProjectStill(project);
  const navigate = useNavigate();
  const bindings = [...(video.state === 'ready' ? video.modules.tuning?.bindings ?? [] : []), ...(still.data?.tuning?.bindings ?? [])];
  if (!bindings.length) return null;
  return <Menu><Menu.Target><Button>Review live draft</Button></Menu.Target>
    <Menu.Dropdown>{bindings.map(({ path }) => <Menu.Item key={path} onClick={() => void navigate({ to: '/projects/$project/artifacts/$', params: { project, _splat: path } })}>{path}</Menu.Item>)}</Menu.Dropdown>
  </Menu>;
}
