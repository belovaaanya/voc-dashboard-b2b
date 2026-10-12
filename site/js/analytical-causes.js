/** J-10: исключаем причину из аналитики, сохраняя исходные оценки и разметку. */
import { createLabels } from './labels.js';

export function isIgnoredCause(value) {
  return typeof value === 'string' && value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ru') === 'не дозвонились';
}

export function ignoredCauseKey(dimension, key, label = (_dimension, value) => value) {
  return isIgnoredCause(key) || isIgnoredCause(label(dimension, key));
}

export function complaintAnnotations(row, reference = null) {
  const label = createLabels(reference);
  return (row.annotations?.length ? row.annotations : [row])
    .filter(annotation => !['problem', 'problem_type', 'domain'].some(field => ignoredCauseKey(field, annotation[field], label)));
}

export function complaintValues(row, field, reference = null) {
  return [...new Set(complaintAnnotations(row, reference).map(annotation => annotation[field])
    .filter(value => typeof value === 'string' && value.trim()))];
}

export function categoryValues(row, reference = null) {
  return typeof row.category === 'string' && row.category.trim() && !ignoredCauseKey('category', row.category, createLabels(reference)) ? [row.category] : [];
}
