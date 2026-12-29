import { directoryRows } from '@/components/club/directory';

test('club officers are distinct from committee leaders and archived positions are omitted', () => {
  const rows = directoryRows({
    members: ['chairperson', 'member', 'secretary', 'treasurer'].map((role) => ({
      role,
      id: role,
      name: role,
      attended: 0,
      marked: 0,
    })),
    rosters: ['current', 'past'].map((id) => ({
      id,
      title: id,
      kind: 'committee',
      archived: id === 'past',
      capacity: null,
      starts_at: null,
    })),
    assignments: ['current', 'past'].map((roster_id) => ({
      roster_id,
      member_id: 'member',
      position: 'chair',
      minutes: null,
    })),
  });
  expect(rows.filter((m) => m.officer).map((m) => m.label)).toEqual(['President', 'secretary', 'treasurer']);
  expect(rows[1].committees).toEqual(['current · chair']);
});
