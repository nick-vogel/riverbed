import { ValidationError } from 'payload'

/**
 * What `payload.create` throws when the unique (feed, guidHash) index refuses an
 * item. Copied from a real one on payload 4.0.0-beta.15 and Mongo: the adapter
 * turns the driver's 11000 into this, and names only the FIRST field of the index.
 *
 * NO GATE COVERS IT. By hand, add a feed whose document lists one guid twice: the
 * feed keeps its ETag and the server logs no "could not store item" line.
 */
export const duplicateItemError = () =>
  new ValidationError({ collection: 'items', errors: [{ message: 'Value must be unique', path: 'feed' }] })
