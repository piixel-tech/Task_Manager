import React from 'react';
import { Copy, MessageCircle } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { clientInviteUrl, type ClientInviteLink } from '../../services/http/clientsApi';
import { toast } from '../../store/useToastStore';
import { formatDate } from '../../utils/time';

export const whatsAppShare = (link: ClientInviteLink) =>
  `https://wa.me/?text=${encodeURIComponent(`Hi ${link.name}, here is your invitation to ${link.project_name}: ${clientInviteUrl(link.token)}`)}`;

/** A freshly made invite link: copy it or send it on WhatsApp. It can't be shown again, only replaced (Resend). */
export const InviteLinkModal: React.FC<{ link: ClientInviteLink | null; onClose: () => void }> = ({ link, onClose }) => {
  const url = link ? clientInviteUrl(link.token) : '';
  const copy = () =>
    navigator.clipboard
      .writeText(url)
      .then(() => toast.success('Link copied'))
      .catch(() => toast.error('Could not copy', 'Select the link and copy it by hand.'));

  return (
    <Modal
      isOpen={!!link}
      onClose={onClose}
      title="Invite link"
      description={link ? `For ${link.name} (${link.email}). Works until ${formatDate(link.expires_at, 'MMM d, yyyy')}. Copy it now: it is not shown again.` : undefined}
      maxWidth="md"
    >
      <div className="space-y-4">
        <Input label="Link" value={url} readOnly onFocus={(e) => e.target.select()} />
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="outline" onClick={() => link && window.open(whatsAppShare(link), '_blank', 'noopener,noreferrer')} leftIcon={<MessageCircle className="h-4 w-4" />}>
            Share on WhatsApp
          </Button>
          <Button onClick={() => void copy()} leftIcon={<Copy className="h-4 w-4" />}>
            Copy link
          </Button>
        </div>
      </div>
    </Modal>
  );
};
