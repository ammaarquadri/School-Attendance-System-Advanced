import { MessageSquareOff, MessageSquare, WifiOff } from 'lucide-react';
import { useSystem } from '../context/SystemContext.jsx';
import { Alert, Badge } from './ui/index.jsx';

/** Compact badge for the top bar. Simulation is always labelled so nobody believes real messages were sent. */
export function ModeBadge() {
  const { loaded, online, simulated, mode } = useSystem();
  if (!loaded) return null;
  if (!online) return <Badge tone="red" data-testid="mode-badge"><WifiOff size={12} /> Server unreachable</Badge>;
  if (simulated) return <Badge tone="amber" data-testid="mode-badge" title="WhatsApp messages are simulated. Nothing is sent to parents."><MessageSquareOff size={12} /> WhatsApp: SIMULATED</Badge>;
  return <Badge tone="green" data-testid="mode-badge" title={`Messages are sent through ${mode}`}><MessageSquare size={12} /> WhatsApp: LIVE</Badge>;
}

/** Larger explanation used on notification-related screens. */
export function SimulationNotice({ className }) {
  const { loaded, simulated } = useSystem();
  if (!loaded || !simulated) return null;
  return (
    <Alert tone="warning" title="Simulation mode - no real WhatsApp messages are sent" className={className} data-testid="simulation-notice">
      Absence alerts are recorded and marked "sent" by a built-in simulator so you can test the workflow. Parents do not receive anything until the school connects the WhatsApp Business API (see README).
    </Alert>
  );
}
