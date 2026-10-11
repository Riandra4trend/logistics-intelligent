// Collision detection for the multi-column board.
//  - Pointer: a stop card / end zone under the pointer wins; inside a column (gaps, header) the closest
//    stop of THAT column is used; outside every column there is no target (drop = cancel).
//  - Keyboard: sortableKeyboardCoordinates already moved the dragged rect onto the next droppable, so
//    the closest card / end zone by corners is the target.
import { closestCenter, closestCorners, pointerWithin, type CollisionDetection, type UniqueIdentifier } from '@dnd-kit/core';
import { isDropRef, type DropRef } from '../logic/dnd';

export const boardCollision: CollisionDetection = (args) => {
  const refs = new Map<UniqueIdentifier, DropRef>();
  for (const c of args.droppableContainers) {
    const data: unknown = c.data.current;
    if (isDropRef(data)) refs.set(c.id, data);
  }
  const inner = args.droppableContainers.filter((c) => {
    const ref = refs.get(c.id);
    return !!ref && ref.type !== 'column';
  });

  if (args.pointerCoordinates) {
    const hits = pointerWithin(args);
    const direct = hits.filter((c) => {
      const ref = refs.get(c.id);
      return !!ref && ref.type !== 'column';
    });
    if (direct.length > 0) return direct;
    const column = hits.find((c) => refs.get(c.id)?.type === 'column');
    if (!column) return [];
    const routeId = refs.get(column.id)?.routeId;
    const inColumn = inner.filter((c) => refs.get(c.id)?.routeId === routeId);
    return inColumn.length > 0 ? closestCenter({ ...args, droppableContainers: inColumn }) : [column];
  }

  return closestCorners({ ...args, droppableContainers: inner });
};
