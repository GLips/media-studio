import { Group, SegmentedControl, Text } from '@mantine/core';
import { createContext } from 'react';
import { useReviewSearch } from '../controllers/review-search.ts';

export const HasLiveDraft = createContext(false);

export function ReviewSourceSwitch({ rendered, hasRender = true }: { rendered: boolean; hasRender?: boolean }) {
  const [, setSearch] = useReviewSearch();
  return <Group gap="gap">
    <Text size="xs">{hasRender ? 'Draft changes appear in the render after your agent bakes them.' : 'Your agent hasn’t rendered this draft yet.'}</Text>
    <SegmentedControl aria-label="Picture source" size="xs" value={rendered ? 'render' : 'stage'}
      data={[{ value: 'stage', label: 'Your draft (live)' }, { value: 'render', label: 'Last render', disabled: !hasRender }]}
      onChange={value => setSearch({ view: value === 'render' ? 'render' : 'stage', r: undefined, vs: undefined, note: undefined })}/>
  </Group>;
}
