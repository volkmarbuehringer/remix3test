import * as s from 'remix/data-schema'
import { maxLength } from 'remix/data-schema/checks'
import { lazy } from 'remix/data-schema/lazy'

import { LIST_ITEM_LABEL_MAX_CHARS, type ListItemInput } from '../../data/lists.ts'

/**
 * One wire shape for a list item, shared by the browser editor and the REST
 * API. The API used to accept only `id`/`label`; a client that read a list and
 * wrote it back through `PUT /api/lists/:id` therefore had every per-item
 * field stripped by the schema before the replace. Keeping the shape in one
 * module makes a metadata field impossible to add to one surface only.
 *
 * A nested list snapshot is one item with `kind: 'list'` and its copied source
 * item array in `items`. The recursive `lazy()` schema keeps every nested row
 * validated by the same leaf/metadata rules as a top-level item.
 *
 * `id` stays optional: `assignStableIds()` in the data layer generates one for
 * a new item, matching the browser editor's behavior.
 */
export const listItemSchema: s.Schema<unknown, ListItemInput> = lazy(() =>
  s.object({
    id: s.optional(s.string()),
    // Longer labels are rejected up front: they cannot be exported intact and
    // made the PDF layout path pathologically slow (see list-pdf.ts).
    label: s.string().pipe(maxLength(LIST_ITEM_LABEL_MAX_CHARS)),
    kind: s.optional(s.enum_(['list'])),
    items: s.optional(s.array(listItemSchema)),
    done: s.optional(s.boolean()),
    priority: s.optional(s.enum_(['low', 'medium', 'high'])),
    due: s.optional(s.string()),
    tags: s.optional(s.array(s.string())),
    updatedAt: s.optional(s.number()),
  }),
)
