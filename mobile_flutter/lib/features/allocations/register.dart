import 'package:dio/dio.dart';
import 'package:intl/intl.dart';

import '../../core/config.dart';

typedef Json = Map<String, dynamic>;
const statuses = ['Assigned', 'In progress', 'Completed'];
String statusLabel(String status) => status == 'Assigned' ? 'Pending' : status;
String dateLabel(String value) {
  final date = DateTime.tryParse(value);
  if (date == null) return value;
  final indianTime = date.isUtc
      ? date.add(const Duration(hours: 5, minutes: 30))
      : date;
  return DateFormat('dd MMM yyyy', 'en_US').format(indianTime);
}

// The original two-column workbook can list several targets in one task.
// Only display explicit TDCs. Never write inferred dates into the register.
final _target = RegExp(
  r'\bTDC\b(?:\s+for\s+completion)?\s*[:\-]?\s*(?:(\d{1,2})[./-](\d{1,2})[./-](\d{4})|((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{2}(?:\d{2})?))\b',
  caseSensitive: false,
);

List<String> descriptionTargets(String description) {
  final labels = <String>{};
  for (final match in _target.allMatches(description)) {
    if (match[4] != null) {
      labels.add(match[4]!);
    } else {
      final iso = [
        match[3]!,
        match[2]!.padLeft(2, '0'),
        match[1]!.padLeft(2, '0'),
      ].join('-');
      if (DateTime.tryParse(iso)?.toIso8601String().split('T').first == iso) {
        labels.add(dateLabel(iso));
      }
    }
  }
  return labels.toList();
}

class Allocation {
  Allocation(this.data);
  final Json data;
  String get path => '/${data['id']}/${data['version']}';
  String get subject =>
      (data['category'] ?? '').isEmpty ? 'No subject' : data['category'];
  String get officer => data['owner'];
  String get description => data['task'];
  String get status => data['status'];
  String get serial => data['serial'] ?? '';
  String? get due => data['due'];
  late final targets = descriptionTargets(description);
  late final history = (data['history'] as List).cast<Json>().reversed.toList();
  late final notes = history
      .where((e) => (e['feedback'] as String?)?.trim().isNotEmpty ?? false)
      .toList();

  bool matches(String query) => [
    subject,
    officer,
    description,
    serial,
    if (due != null) due!,
    ...notes.map((e) => e['feedback'] as String),
  ].any((s) => s.toLowerCase().contains(query.toLowerCase().trim()));

  static int order(Allocation a, Allocation b) {
    final ai = a.data['source_row'] as int?, bi = b.data['source_row'] as int?;
    if (ai == null && bi == null) {
      return (b.data['id'] as int).compareTo(a.data['id']);
    }
    if (ai == null) return -1;
    if (bi == null) return 1;
    final byDate = (b.data['assigned'] as String? ?? '').compareTo(
      a.data['assigned'] ?? '',
    );
    return byDate != 0 ? byDate : ai.compareTo(bi);
  }
}

final measures = <String, bool Function(Allocation)>{
  'With feedback': (a) => a.notes.isNotEmpty,
  'Awaiting feedback': (a) => a.notes.isEmpty,
  'With TDC': (a) => a.due != null || a.targets.isNotEmpty,
  'In progress': (a) => a.status == 'In progress',
  'Completed': (a) => a.status == 'Completed',
};

Map<String, List<Allocation>> grouped(
  Iterable<Allocation> rows, {
  bool byOfficer = false,
}) {
  final groups = <String, List<Allocation>>{};
  for (final a in rows) {
    (groups[byOfficer ? a.officer : a.subject] ??= []).add(a);
  }
  return groups;
}

class RegisterError implements Exception {
  const RegisterError(this.message);
  final String message;
  @override
  String toString() => message;
}

class AllocationApi {
  AllocationApi({Dio? client})
    : _client =
          client ??
          Dio(
            BaseOptions(
              baseUrl: AppConfig.apiBaseUrl,
              connectTimeout: AppConfig.requestTimeout,
              receiveTimeout: AppConfig.requestTimeout,
              sendTimeout: AppConfig.requestTimeout,
            ),
          );
  final Dio _client;

  Future<dynamic> _request(
    String method,
    String path, {
    Object? body,
    String? password,
  }) async {
    try {
      final result = await _client.request(
        '/api/work-allocation$path',
        data: body,
        options: Options(
          method: method,
          followRedirects: false,
          headers: {if (password != null) 'Authorization': 'Bearer $password'},
        ),
      );
      return result.data;
    } on DioException catch (error) {
      final data = error.response?.data;
      final detail = data is Map ? data['detail'] : null;
      if (detail is String && detail != 'Not Found') {
        throw RegisterError(detail);
      }
      if (error.response?.statusCode == 422) {
        throw const RegisterError(
          'Check the officer, description, date and text lengths.',
        );
      }
      throw const RegisterError(
        'Could not reach the work register. Check your connection and try again.',
      );
    }
  }

  Future<List<Allocation>> load({String? trashPassword}) async {
    final data = await _request(
      'GET',
      trashPassword == null ? '' : '?deleted=true',
      password: trashPassword,
    );
    if (data is! List) {
      throw const RegisterError('Unexpected response from the register.');
    }
    return data.cast<Json>().map(Allocation.new).toList()
      ..sort(Allocation.order);
  }

  Future<void> authorize(String password) =>
      _request('POST', '/authorize', password: password);
  Future<Allocation> details(Allocation row, String password) async =>
      Allocation(await _request('GET', row.path, password: password));
  Future<void> create(List<Json> rows, String password) =>
      _request('POST', '', body: rows, password: password);
  Future<void> edit(Allocation row, Json body, String password) =>
      _request('PUT', row.path, body: body, password: password);
  Future<void> feedback(Allocation row, String text, String? due) => _request(
    'POST',
    '${row.path}/feedback',
    body: {'feedback': text, if (due != row.due) 'due': due},
  );
  Future<void> remove(Allocation row, String password) =>
      _request('DELETE', row.path, password: password);
  Future<void> restore(Allocation row, String password) =>
      _request('POST', '${row.path}/restore', password: password);
  void close() => _client.close();
}
