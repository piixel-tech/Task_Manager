import React from 'react';
import { Avatar, type AvatarProps } from '../../../components/ui/Avatar';
import type { ChatGroup } from '../../../services/http/chatApi';

/** A group's photo, or its initials until an admin adds one. */
export const GroupAvatar: React.FC<{ group: Pick<ChatGroup, 'name' | 'icon'>; size?: AvatarProps['size']; className?: string }> = ({ group, size = 'md', className }) => (
  <Avatar name={group.name} src={group.icon?.url} size={size} className={className} />
);
