import 'dart:convert';
import 'dart:typed_data';

import 'package:csv/csv.dart';
import 'package:excel_community/excel_community.dart' as xls;

import 'register.dart';

const officerNames = ['DCM', 'ACM - II', 'ACM/I', 'ACM/III', 'DRM'];
const subjectNames = [
  'Passenger Amenities & Freight',
  'Freight',
  'Catering',
  'NFR',
  'Passenger Amenities',
  'PRS and UTS',
  'Parcels',
  'Ticket checking',
  'Pay and Use toilets',
  'Parking',
  'Stores',
  'Train Services',
  'Rail Madad',
  'Computerization - PH 17',
  'Division Issues',
  'CSR issues',
];

bool validDate(String value) {
  final date = DateTime.tryParse(value);
  return date != null && date.toIso8601String().split('T').first == value;
}

List<Json> workbookRows(List<List<String>> rows) {
  final title = RegExp(
    r'^ASSIGNMENT OF WORKS\s*::\s*(\d\d)-(\d\d)-(\d{4})$',
    caseSensitive: false,
  ).firstMatch(rows.isEmpty || rows.first.length < 2 ? '' : rows.first[1]);
  if (title == null) {
    throw const RegisterError(
      'Expected ASSIGNMENT OF WORKS :: DD-MM-YYYY in cell B1.',
    );
  }
  final assigned = '${title[3]}-${title[2]}-${title[1]}';
  if (!validDate(assigned)) throw const RegisterError('Invalid register date.');
  final batch = <Json>[];
  var owner = '', subject = '';
  for (var i = 1; i < rows.length; i++) {
    final row = rows[i];
    if (row.every((cell) => cell.isEmpty)) continue;
    final serial = row.first, task = row.length > 1 ? row[1] : '';
    if (row.skip(2).any((cell) => cell.isNotEmpty)) {
      throw RegisterError('Unexpected data after column B in row ${i + 1}.');
    }
    if (serial == 'DRM' && task.isEmpty || officerNames.contains(task)) {
      owner = task.isEmpty ? 'DRM' : task;
      subject = '';
    } else if (serial.isEmpty && subjectNames.contains(task)) {
      subject = task;
    } else {
      if (owner.isEmpty ||
          (owner != 'DRM' && subject.isEmpty) ||
          task.isEmpty ||
          task.length > 2000 ||
          serial.length > 20) {
        throw RegisterError(
          'Check the heading or description in row ${i + 1}.',
        );
      }
      batch.add({
        'owner': owner,
        'category': subject,
        'task': task,
        'serial': serial,
        'assigned': assigned,
        'source_row': i + 1,
      });
    }
  }
  if (batch.isEmpty || batch.length > 1000) {
    throw const RegisterError('Expected 1–1,000 works.');
  }
  return batch;
}

const csvHeaders = {
  'task': [
    'task',
    'work',
    'work allocation',
    'description',
    'work description',
  ],
  'owner': ['officer', 'owner', 'assigned to', 'assignee', 'staff', 'name'],
  'due': [
    'tdc',
    'due',
    'due date',
    'deadline',
    'target date',
    'tdc (yyyy-mm-dd)',
  ],
  'status': ['status'],
  'feedback': ['feedback', 'remarks', 'comments'],
  'category': ['subject', 'category'],
  'serial': ['serial', 'sl no', 'sl. no.'],
};

List<Json> csvRows(String source) {
  const reader = CsvToListConverter(
    shouldParseNumbers: false,
    allowInvalid: false,
    eol: '\n',
  );
  final rows = reader
      .convert<String>(source.replaceAll('\r\n', '\n').replaceAll('\r', '\n'))
      .where((row) => row.any((s) => s.trim().isNotEmpty))
      .toList();
  if (rows.length < 2 ||
      rows.length > 1001 ||
      rows.any((r) => r.length != rows.first.length)) {
    throw const RegisterError(
      'Use a CSV with headers and 1–1,000 rows of equal width.',
    );
  }
  final indices = csvHeaders.map(
    (key, names) => MapEntry(
      key,
      rows.first.indexWhere((s) => names.contains(s.trim().toLowerCase())),
    ),
  );
  if (indices['task'] == -1) {
    indices['task'] = indices['category']!;
    indices['category'] = -1;
  }
  if (indices['task'] == -1 || indices['owner'] == -1) {
    throw const RegisterError(
      'Include Work description and Officer columns in the CSV.',
    );
  }
  return rows.skip(1).map((row) {
    final item = <String, dynamic>{
      for (final entry in indices.entries)
        if (entry.value >= 0) entry.key: row[entry.value].trim(),
    };
    if (item['task'] == '' || item['owner'] == '') {
      throw const RegisterError('Every row needs a description and officer.');
    }
    if (item['due'] == '') item.remove('due');
    if (item['due'] != null && !validDate(item['due'])) {
      throw const RegisterError('Use YYYY-MM-DD for TDC dates.');
    }
    final status = (item['status'] ?? '').toLowerCase();
    item['status'] = status == '' || status == 'pending'
        ? 'Assigned'
        : statuses.firstWhere(
            (s) => s.toLowerCase() == status,
            orElse: () => throw const RegisterError(
              'Use Pending, In progress or Completed for status.',
            ),
          );
    return item;
  }).toList();
}

// Decode in a worker isolate so reading a workbook never stalls scrolling.
List<Json> decodeRegister((String, Uint8List) file) {
  try {
    final (name, bytes) = file;
    if (name.toLowerCase().endsWith('.csv')) return csvRows(utf8.decode(bytes));
    if (!name.toLowerCase().endsWith('.xlsx')) {
      throw const RegisterError('Choose an .xlsx or .csv file.');
    }
    final table = xls.Excel.decodeBytes(bytes).tables.values.first;
    return workbookRows(
      table.rows
          .map(
            (row) => row
                .map((cell) => cell?.value?.toString().trim() ?? '')
                .toList(),
          )
          .toList(),
    );
  } on RegisterError {
    rethrow;
  } catch (_) {
    throw const RegisterError(
      'Could not read this register. Check the file format.',
    );
  }
}
