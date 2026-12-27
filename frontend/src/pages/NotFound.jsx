import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { homeFor } from '../lib/format.js';
import { EmptyState, Card } from '../components/ui/index.jsx';

export default function NotFound() {
  const { user } = useAuth();
  return <Card><EmptyState heading="h1" icon={Compass} title="Page not found" message="That page does not exist, or you do not have access to it." action={<Link className="text-sm font-semibold text-indigo-600 hover:underline" to={homeFor(user)}>Go to your dashboard</Link>} /></Card>;
}
