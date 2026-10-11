// CSV columns of POST /orders/import/csv (docs/API.md §3), in contract order.
// "required" mirrors the required OrderCreate fields (external_ref, service_type, customer_*, dropoff.address).
export const CSV_COLUMNS = [
  { name: 'external_ref', required: true },
  { name: 'service_type', required: true },
  { name: 'customer_name', required: true },
  { name: 'customer_phone', required: true },
  { name: 'address', required: true },
  { name: 'lat', required: false },
  { name: 'lng', required: false },
  { name: 'address_type', required: false },
  { name: 'window_start', required: false },
  { name: 'window_end', required: false },
  { name: 'weight_kg', required: false },
  { name: 'volume_m3', required: false },
  { name: 'parcel_count', required: false },
  { name: 'cod_amount', required: false },
  { name: 'handling_notes', required: false },
  { name: 'pickup_address', required: false },
  { name: 'pickup_lat', required: false },
  { name: 'pickup_lng', required: false },
] as const;

export type CsvColumn = (typeof CSV_COLUMNS)[number];

export function isCsvFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.csv') || file.type === 'text/csv';
}
