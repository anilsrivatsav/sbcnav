List<Map<String, dynamic>> stationAmenities(Object? raw) {
  if (raw is! Map) return const [];
  final target = <Map<String, dynamic>>[];
  final amenities = Map<String, dynamic>.from(raw);
  void add(String group, String title, Object? value) {
    if (value == null ||
        '$value'.trim().isEmpty ||
        '$value'.toLowerCase() == 'na')
      return;
    target.add({'report_group': group, 'amenity': title, 'details': value});
  }

  final infra = _map(amenities['infra']);
  add('Station infrastructure', 'FOB', infra['fob_details']);
  add('Station infrastructure', 'Shelters', infra['shelter_details']);
  for (final rawPlatform in _list(amenities['platforms'])) {
    final platform = _map(rawPlatform);
    add(
      'Platforms',
      '${platform['platform'] ?? 'Platform'}',
      'Length ${platform['length_m'] ?? '-'} m',
    );
  }
  final wheelchair = _map(amenities['wheelchairs']);
  add('Accessibility', 'Wheelchairs', wheelchair['available_good_condition']);
  final trolley = _map(amenities['trolley']);
  add('Accessibility', 'Trolley path', trolley['trolley_path']);
  final access = _map(amenities['pf_extension_status']);
  add('Accessibility', 'Lifts', access['lift_details']);
  add('Accessibility', 'Ramps', access['ramp_details']);
  add('Accessibility', 'Escalators', access['escalator_details']);
  for (final rawNorm in _list(amenities['norms'])) {
    final norm = _map(rawNorm);
    final detail = '${norm['norm'] ?? ''}'.trim();
    if (detail.isEmpty) continue;
    final quantity = '${norm['norm_quantity'] ?? ''}'.trim();
    add(
      'Norms: ${norm['amenity'] ?? 'Other'}',
      detail,
      quantity.isEmpty ? 'Norm recorded' : quantity,
    );
  }
  return target;
}

List<dynamic> _list(Object? value) => value is List ? value : const [];
Map<String, dynamic> _map(Object? value) =>
    value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};
