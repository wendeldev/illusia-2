// Vestir um item: usado por tudo o que equipa (bolsa, loja, drops), para o personagem mostrar sempre o que acabou de vestir.
import { EQUIPMENT, getItem } from '../data';
import { STARTER_WEAPONS, usableBy } from '../data/gear';
import type { EquipmentDef, Slot } from '../types';
import type { Progress } from './progress';

/** Peças que o traje cobre. */
export const CLOTHES: Slot[] = ['armor', 'gloves', 'pants', 'boots', 'cape', 'helmet'];

/** Põe o item no espaço dele. Entre o traje e as peças de roupa, aparece o último vestido. */
export function wear(p: Progress, id: string): void {
  const slot = getItem(id).slot;
  p.equipped[slot] = id;
  if (slot === 'costume') p.costumeOn = true;
  else if (CLOTHES.includes(slot)) p.costumeOn = false;
}

const power = (e: EquipmentDef) => e.atk ?? 0;
/** O item, se a classe puder usar; se não (espada para a Maga, por exemplo), a arma da classe de força mais próxima.
 * Nulo quando não há equivalente (traje do Guerreiro). */
export function fitForClass(id: string, classId: string | undefined): string | null {
  const e = getItem(id);
  if (usableBy(e, classId)) return id;
  if (e.slot !== 'weapon') return null;
  const pool = EQUIPMENT.filter((w) => w.slot === 'weapon' && !w.passOnly && (w.rarity ?? 0) < 7 && !STARTER_WEAPONS.has(w.id) && usableBy(w, classId));
  return pool.reduce<EquipmentDef | null>((a, w) => (!a || Math.abs(power(w) - power(e)) < Math.abs(power(a) - power(e)) ? w : a), null)?.id ?? null;
}
