const commentsOf = (object: object): unknown[] => {
  const { comments } = object as { comments?: unknown }
  return Array.isArray(comments) ? comments : []
}

/**
 * A value OCF has no field for, kept on an object as the comment `<label>: <value>`, which OCF
 * export and import carry.
 */
export function commentField<T extends string>(
  label: string,
  parse: (value: string) => T | undefined,
) {
  const prefix = `${label}: `
  const read = (comment: unknown) =>
    typeof comment === 'string' && comment.startsWith(prefix)
      ? parse(comment.slice(prefix.length))
      : undefined
  const is = (comment: unknown) => read(comment) !== undefined
  return {
    is,
    get: (object: object): T | undefined =>
      commentsOf(object)
        .map(read)
        .find(value => value !== undefined),
    set: (object: Record<string, unknown>, value: T | ''): void => {
      const comments = [
        ...commentsOf(object).filter(c => !is(c)),
        ...(value ? [`${prefix}${value}`] : []),
      ]
      if (comments.length) object['comments'] = comments
      else delete object['comments']
    },
  }
}
