import type { Person } from '../api';
import { Rostinho, useBoneco } from '../chibi/Chibi';

/** Quem é: o chibizinho da pessoa ou, enquanto ela não tem um, a foto ou a inicial. */
export function Avatar({ person, size = 44 }: { person: Pick<Person, 'displayName' | 'color' | 'avatarUrl'> & { id?: string }; size?: number }) {
  const boneco = useBoneco(person.id);
  const initial = person.displayName.trim().charAt(0).toUpperCase() || '?';
  if (boneco) return <Rostinho {...boneco} tamanho={size} nome={person.displayName} cor={person.color} />;
  if (person.avatarUrl) {
    return (
      <img
        className="avatar"
        src={person.avatarUrl}
        alt={`Foto de ${person.displayName}`}
        width={size}
        height={size}
        style={{ width: size, height: size, borderColor: person.color }}
      />
    );
  }
  return (
    <span
      className="avatar"
      role="img"
      aria-label={person.displayName}
      style={{ width: size, height: size, background: person.color, fontSize: size * 0.42 }}
    >
      {initial}
    </span>
  );
}
