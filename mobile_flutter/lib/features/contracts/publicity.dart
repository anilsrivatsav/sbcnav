import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../data/local/app_database.dart';
import '../../data/remote/mobile_api.dart';
import '../../data/sync/sync_service.dart';
import 'contract_filters.dart';

/// A station can list the same contract against several assets. Both the home
/// card and the contract list use registry records instead of station totals.
final publicityProvider = FutureProvider<List<Map>>((ref) async {
  ref.watch(referenceRevisionProvider);
  final api = ref.watch(mobileApiProvider);
  final database = ref.watch(databaseProvider);
  const cacheKey = 'publicity_contracts_json';
  final rows = <Map>[];
  try {
    var page = 1;
    while (true) {
      final result = await api.contracts(page: page);
      final items = (result['items'] as List).cast<Map>();
      final total = result['pagination']['total'] as int;
      rows.addAll(items);
      if (rows.length == total) break;
      if (items.isEmpty || rows.length > total) {
        throw StateError('Incomplete contract registry. Saved data kept.');
      }
      page++;
    }
  } catch (_) {
    final saved = await database.metadata(cacheKey);
    if (saved == null) rethrow;
    return (jsonDecode(saved) as List).cast<Map>();
  }
  final publicity = rows.where(isPublicityRegistryContract).toList();
  await database.setMetadata(cacheKey, jsonEncode(publicity));
  return publicity;
});
