import { ForbiddenException } from '@nestjs/common';
import { inArray, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { INLINE_ENTITY_TYPES, type EntityType } from '@bookorbit/types';
import { buildContentFilterClauses } from '../../../common/utils/content-filter-sql.utils';
import * as schema from '../../../db/schema';
import { books } from '../../../db/schema';
import type { EntityBookScope } from './entity-strategy.interface';

type Db = NodePgDatabase<typeof schema>;

export const ENTITY_BOOK_RELATIONS: Record<EntityType, { table: string; entityIdColumn: string }> = {
  author: { table: 'book_authors', entityIdColumn: 'author_id' },
  genre: { table: 'book_genres', entityIdColumn: 'genre_id' },
  tag: { table: 'book_tags', entityIdColumn: 'tag_id' },
  narrator: { table: 'book_narrators', entityIdColumn: 'narrator_id' },
  series: { table: 'book_series_memberships', entityIdColumn: 'series_id' },
  publisher: { table: 'book_metadata', entityIdColumn: 'publisher' },
  language: { table: 'book_metadata', entityIdColumn: 'language' },
};

export function buildEntityBookScopeClauses(db: Db, scope: EntityBookScope): SQL[] {
  if (scope.libraryIds.length === 0) return [sql`false`];

  return [inArray(books.libraryId, scope.libraryIds), ...(scope.contentFilters ? buildContentFilterClauses(scope.contentFilters, db) : [])];
}

export function entityVisibleInScope(db: Db, entityType: EntityType, entityId: AnyColumn, scope: EntityBookScope): SQL {
  const { table, entityIdColumn } = ENTITY_BOOK_RELATIONS[entityType];
  const relation = sql.raw(`${table} scoped_relation`);
  const relatesToEntity = sql`${sql.raw(`scoped_relation.${entityIdColumn}`)} = ${entityId}`;
  const usedInScope = sql`EXISTS (
    SELECT 1
    FROM ${relation}
    JOIN ${books} ON scoped_relation.book_id = ${books.id}
    WHERE ${sql.join([relatesToEntity, ...buildEntityBookScopeClauses(db, scope)], sql` AND `)}
  )`;
  const existsOnlyThroughBooks = INLINE_ENTITY_TYPES.some((inlineType) => inlineType === entityType);
  if (existsOnlyThroughBooks) return usedInScope;
  return sql`(${usedInScope} OR NOT EXISTS (SELECT 1 FROM ${relation} WHERE ${relatesToEntity}))`;
}

export async function assertEntityRelationsWithinLibraries(
  db: Db,
  relationTableName: string,
  relationEntityIdColumn: string,
  entityIds: number[],
  libraryIds: number[],
): Promise<void> {
  if (entityIds.length === 0) return;

  const relationTable = sql.raw(relationTableName);
  const relationEntityId = sql.raw(`scoped_relation.${relationEntityIdColumn}`);
  const relationBookId = sql.raw('scoped_relation.book_id');
  const entityIdList = sql.join(
    entityIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const outsideLibraryCondition =
    libraryIds.length > 0
      ? sql`${books.libraryId} NOT IN (${sql.join(
          libraryIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : sql`true`;

  const result = await db.execute(sql`
    SELECT 1
    FROM ${relationTable} scoped_relation
    JOIN ${books} ON ${relationBookId} = ${books.id}
    WHERE ${relationEntityId} IN (${entityIdList})
      AND ${outsideLibraryCondition}
    LIMIT 1
  `);

  if (result.rows.length > 0) {
    throw new ForbiddenException('Entity is used by a library you cannot edit');
  }
}
