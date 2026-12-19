/// Same authoritative source boundary as the Next.js Publicity module.
bool isPublicityRegistryContract(Map<dynamic, dynamic> row) {
  final source = row['source'];
  if (source is! Map) return false;
  final system = '${source['system'] ?? ''}'.toLowerCase().replaceAll(
    RegExp(r'[^a-z0-9]'),
    '',
  );
  return system == 'eauction';
}

Iterable<String> registryStations(Map row) =>
    (row['assets'] as List? ?? const [])
        .whereType<Map>()
        .map((asset) => '${asset['station_code'] ?? ''}'.trim().toUpperCase())
        .where((code) => code.isNotEmpty)
        .toSet();

/// Adapt the register to the flat station and report fields.
Map<String, dynamic> publicityDetail(Map<String, dynamic> row) {
  final period = row['period'] as Map?;
  final fees = row['financials'] as Map?;
  return {
    ...row,
    'contract_key': row['contract_number'] ?? row['contract_id'],
    'station_code': registryStations(row).join(', '),
    'sub_category': row['category'],
    'policy': row['policy_code'],
    'licensee_name': (row['contractor'] as Map?)?['legal_name'],
    'valid_from': period?['start'],
    'valid_to': period?['end'],
    'annual_license_fee': fees?['annual_license_fee'],
    'quarterly_license_fee': fees?['quarterly_license_fee'],
    'payment_total': (row['payment_summary'] as Map?)?['amount_paid'],
  };
}
