export function isAddressPart(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && !/[\s./\\]/u.test(name)
}
