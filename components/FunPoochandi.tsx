/**
 * FUN, removable: the highlighted "He is Pooochandi!" line under a caption that describes him.
 * See lib/funPoochandi.ts for what counts and how to remove it.
 */
import { isPoochandi, POOCHANDI_TEXT } from '@/lib/funPoochandi';

export function FunPoochandi({ text }: { text: string }) {
  if (!isPoochandi(text)) return null;
  return (
    <p style={{ margin: '10px 0 0' }}>
      <mark
        style={{
          background: 'linear-gradient(100deg, #ffe600 0%, #ffd000 100%)',
          color: '#1a1400',
          fontWeight: 800,
          padding: '2px 10px',
          borderRadius: 4,
          boxShadow: '0 0 0 2px rgba(255, 214, 0, 0.35)'
        }}
      >
        {POOCHANDI_TEXT}
      </mark>
    </p>
  );
}
