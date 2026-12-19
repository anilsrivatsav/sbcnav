import '../contract_registry.dart';
import '../remote/mobile_api.dart';
import '../work_status.dart';

typedef RegisterRows = List<Map<String, dynamic>>;

/// A null list means that register failed validation or could not be fetched.
/// Other complete registers can still replace their own cached rows.
class ReferenceSnapshot {
  const ReferenceSnapshot({this.units, this.works, this.publicity});

  final RegisterRows? units;
  final RegisterRows? works;
  final RegisterRows? publicity;

  List<String> get stale => [
        if (units == null) 'catering',
        if (works == null) 'works',
        if (publicity == null) 'publicity',
      ];

  static RegisterRows _validate(List items, String key, Object? total) {
    final rows =
        items.map((row) => Map<String, dynamic>.from(row as Map)).toList();
    final ids = rows.map((row) => '${row[key] ?? ''}'.trim()).toSet();
    if (rows.isEmpty ||
        total != rows.length ||
        ids.contains('') ||
        ids.length != rows.length) {
      throw StateError('Incomplete or duplicate $key records');
    }
    return rows;
  }

  factory ReferenceSnapshot.fromResponses(
    Map<String, dynamic> bootstrap,
    Map<String, dynamic> unitPage,
    Map<String, dynamic> workPage,
  ) {
    final units = _validate(
      unitPage['items'] as List,
      'unit_no',
      unitPage['pagination']['total'],
    );
    final works = _validate(
      workPage['items'] as List,
      'project_id',
      workPage['pagination']['total'],
    );
    final register = bootstrap['all_works'] as List? ?? const [];
    final totals = bootstrap['portfolio_totals'] as Map?;
    final expectedIds =
        register.map((row) => '${(row as Map)['project_id']}').toSet();
    if (totals?['works'] != works.length ||
        expectedIds.length != works.length ||
        works.any((row) => !expectedIds.contains('${row['project_id']}'))) {
      throw StateError(
          'The works register changed during download. Retry refresh.');
    }
    final publicity = bootstrap['publicity_contracts'] as List?;
    return ReferenceSnapshot(
      units: units,
      works: works,
      publicity: publicity == null
          ? null
          : _validate(publicity, 'contract_id', totals?['publicity']),
    );
  }

  static Future<ReferenceSnapshot> download(MobileApi api) async {
    Future<RegisterRows?> fetch(
      String key,
      Future<Map<String, dynamic>> Function(int) load,
    ) async {
      try {
        final first = await load(1);
        final total = first['pagination']['total'] as int;
        final items = <dynamic>[];
        var page = first;
        for (var n = 1;; n++) {
          final batch = page['items'] as List;
          final meta = page['pagination'] as Map;
          if (meta['total'] != total ||
              (meta['page'] ?? n) != n ||
              batch.isEmpty) {
            throw StateError('Incomplete register');
          }
          items.addAll(batch);
          if (items.length >= total) break;
          page = await load(n + 1);
        }
        final rows = _validate(items, key, total);
        if (key == 'project_id') {
          final completed = rows.where(isWorkComplete).length;
          if (first['completed'] != completed ||
              first['open'] != total - completed) {
            throw StateError('Work totals changed during refresh');
          }
        }
        if (key == 'contract_id') {
          final publicity = rows.where(isPublicityRegistryContract).toList();
          if (publicity.isEmpty) throw StateError('Missing publicity register');
          return publicity;
        }
        return rows;
      } catch (_) {
        // Retain the last complete copy and flag the failed register in the UI.
        return null;
      }
    }

    final lists = await Future.wait([
      fetch('unit_no', (n) => api.cateringUnits(page: n)),
      fetch('project_id', (n) => api.referenceWorks(page: n)),
      fetch('contract_id', (n) => api.contracts(page: n)),
    ]);
    return ReferenceSnapshot(
      units: lists[0],
      works: lists[1],
      publicity: lists[2],
    );
  }

  Map<String, dynamic> updateStation(String code, Map<String, dynamic> detail) {
    final station = code.toUpperCase();
    final localUnits = units
        ?.where((row) => '${row['station_code']}'.toUpperCase() == station)
        .toList();
    final existing = {
      for (final row
          in (detail['contracts'] as List? ?? const []).whereType<Map>())
        row['unit_no']: row,
    };
    Map<String, dynamic> stationContract(Map<String, dynamic> unit) {
      final old = existing[unit['unit_no']];
      return {
        if (old != null &&
            old['licensee_name'] == unit['licensee_name'] &&
            old['contract_from'] == unit['contract_from'])
          for (final field in [
            'earnings',
            'earnings_total',
            'payment_total',
            'availability_remarks',
          ])
            if (old.containsKey(field)) field: old[field],
        ...unit,
        'valid_from': unit['contract_from'],
        'valid_to': unit['valid_to'] ?? unit['contract_to'],
      };
    }

    return {
      for (final entry in detail.entries)
        if (entry.key != 'publicity_contracts' || publicity == null)
          entry.key: entry.value,
      if (localUnits != null) ...{
        'units': localUnits,
        'contracts': localUnits.map(stationContract).toList(),
      },
      if (publicity != null)
        'commercial_contracts': [
          for (final row in publicity!)
            if (registryStations(row).contains(station))
              {...publicityDetail(row), 'station_code': station},
        ],
      if (works != null)
        'works': works!
            .where(
              (row) => (row['station_codes'] as List? ?? [row['station_code']])
                  .any((value) => '$value'.toUpperCase() == station),
            )
            .toList(),
    };
  }
}
