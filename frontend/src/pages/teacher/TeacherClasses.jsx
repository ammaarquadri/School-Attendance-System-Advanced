import { BookOpen } from 'lucide-react';
import { teacherApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { Async, Card, EmptyState, PageHeader, PageSkeleton } from '../../components/ui/index.jsx';
import { formatLongDate } from '../../lib/dates.js';
import { ClassCard } from './TeacherDashboard.jsx';

export default function TeacherClasses() {
  const state = useAsync(() => teacherApi.dashboard(), []);
  return (
    <>
      <PageHeader eyebrow="Teacher" title="My classes" subtitle={state.data ? `Status for ${formatLongDate(state.data.date)}` : ' '} />
      <Async state={state} skeleton={<PageSkeleton rows={1} />}>
        {(d) => d.classes.length === 0
          ? <Card><EmptyState icon={BookOpen} title="No classes assigned yet" message="Ask the school administrator to assign a class to you." /></Card>
          : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{d.classes.map((c) => <ClassCard key={c.class_id} c={c} today={d.date} />)}</div>}
      </Async>
    </>
  );
}
