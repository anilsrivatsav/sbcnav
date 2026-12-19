// The monitoring API can mark a work complete before its text is updated.
String _label(Map row) {
  final effective = '${row['effective_status'] ?? ''}'.trim();
  return effective.isNotEmpty ? effective : '${row['status'] ?? ''}'.trim();
}

final _completed = RegExp(r'^(completed?|done)\b', caseSensitive: false);

bool isWorkComplete(Map row) {
  final flag = row['completed'];
  return flag is bool ? flag : _completed.hasMatch(_label(row));
}

String workStatus(Map row) {
  final label = _label(row);
  if (isWorkComplete(row)) {
    return _completed.hasMatch(label) ? label : 'Completed';
  }
  if (_completed.hasMatch(label)) return 'Open';
  return label.isEmpty ? 'Status unavailable' : label;
}
