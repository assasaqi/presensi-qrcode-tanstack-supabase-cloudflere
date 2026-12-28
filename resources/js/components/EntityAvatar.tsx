import { User } from '@phosphor-icons/react';

interface EntityAvatarProps {
  photoUrl?: string | null;
  name: string;
}

/** Small square avatar for teacher/student table rows and mobile cards. */
export function EntityAvatar({ photoUrl, name }: EntityAvatarProps) {
  return photoUrl ? (
    <img className="entity-avatar" src={photoUrl} alt={`Foto ${name}`} />
  ) : (
    <span className="entity-avatar entity-avatar-empty" aria-hidden="true">
      <User size={15} />
    </span>
  );
}
