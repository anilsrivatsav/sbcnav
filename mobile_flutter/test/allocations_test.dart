import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rail_inspect/core/theme/app_theme.dart';
import 'package:rail_inspect/features/allocations/allocation_screen.dart';
import 'package:rail_inspect/features/allocations/feedback.dart';
import 'package:rail_inspect/features/allocations/imports.dart';
import 'package:rail_inspect/features/allocations/register.dart';

class TestRegister extends AllocationApi {
  String? saved;
  String? authorized;
  @override
  Future<List<Allocation>> load({String? trashPassword}) async => [
    Allocation({
      'id': 1,
      'version': 2,
      'category': 'Freight',
      'owner': 'DCM',
      'status': 'Assigned',
      'task': 'Inspect goods shed',
      'serial': '1',
      'due': '2026-12-21',
      'history': <Json>[
        {'at': '2026-12-16T10:00:00Z', 'feedback': 'Initial comment'},
        {'at': '2026-12-17T20:00:00Z', 'feedback': 'Site visited'},
        if (saved != null) {'at': '2026-12-18T20:00:00Z', 'feedback': saved},
      ],
    }),
  ];
  @override
  Future<void> authorize(String password) async {
    authorized = password;
    throw const RegisterError('Incorrect password');
  }

  @override
  Future<void> feedback(Allocation row, String text, String? due) async {
    expect(row.path, '/1/2');
    expect(due, '2026-12-21');
    saved = text;
  }
}

void main() {
  test('Display distinct TDCs from workbook text without assigning a date', () {
    final work = Allocation({
      'task':
          'LOA 31-01-2026. TDC : 31.12.2026. TDC: 31-12-2026. TDC: 31-03.2027. TDC: 31-02-2027. TDC for completion - Dec 26.',
    });
    expect(work.targets, ['31 Dec 2026', '31 Mar 2027', 'Dec 26']);
    expect(measures['With TDC']!(work), isTrue);
    expect(work.due, isNull);
  });
  testWidgets('Saved TDC has priority over text in a description', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: FeedbackNotes(
            notes: [],
            due: '2026-12-20',
            targets: ['Dec 26'],
          ),
        ),
      ),
    );
    expect(find.text('TDC  20 Dec 2026'), findsOneWidget);
    expect(find.text('TDC  Dec 26'), findsNothing);
  });
  test('Original sheet headings and serial numbers stay aligned', () {
    final result = workbookRows([
      ['', 'ASSIGNMENT OF WORKS :: 20-11-2026'],
      ['I', 'DCM'],
      ['', 'Freight'],
      ['1', 'Inspect goods shed'],
      ['II', 'ACM/I'],
      ['', 'Parking'],
      ['2', 'Review licences'],
    ]);
    expect(result.length, 2);
    expect(result.first['assigned'], '2026-11-20');
    expect(result.first['owner'], 'DCM');
    expect(result.last['category'], 'Parking');
    expect(result.last['serial'], '2');
    expect(result.last['source_row'], 7);
    expect(grouped(result.map(Allocation.new), byOfficer: true).keys, [
      'DCM',
      'ACM/I',
    ]);
  });
  test('CSV imports description, subject, officer, date and quoted feedback', () {
    final row = csvRows(
      'Description,Subject,Officer,TDC,Feedback\r\nInspect,Freight,DCM,2026-12-21,"One, two"\r\n',
    ).single;
    expect(row['owner'], 'DCM');
    expect(row['feedback'], 'One, two');
    expect(row['due'], '2026-12-21');
    expect(row['category'], 'Freight');
    expect(
      () => csvRows('Officer,Description,TDC\nDCM,Inspect,2026-02-30'),
      throwsA(isA<RegisterError>()),
    );
  });
  testWidgets('Long feedback collapses and expands', (tester) async {
    final long = 'A long note about progress. ' * 10;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light,
        home: Scaffold(
          body: FeedbackNotes(
            notes: [
              {'at': '2026-12-17T20:00:00Z', 'feedback': long},
            ],
            due: null,
          ),
        ),
      ),
    );
    expect(find.text(long), findsNothing);
    await tester.tap(find.text('Read more'));
    await tester.pumpAndSettle();
    expect(find.text(long), findsOneWidget);
  });
  testWidgets('Browse and save feedback freely, protect management actions', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(355, 1150);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final api = TestRegister();
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light,
        home: AllocationScreen(api: api),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Subject (1)'), findsOneWidget);
    await tester.tap(find.text('Officer (1)'));
    await tester.pumpAndSettle();
    expect(find.text('DCM'), findsOneWidget);
    await tester.tap(find.text('All works'));
    await tester.pumpAndSettle();
    expect(find.text('Inspect goods shed'), findsOneWidget);
    expect(find.text('Assigned'), findsNothing);
    expect(find.text('Section'), findsNothing);
    expect(find.text('18 Dec 2026'), findsOneWidget);
    expect(find.text('Site visited'), findsOneWidget);
    expect(find.text('Initial comment'), findsNothing);
    final tdc = tester.widget<Text>(find.text('TDC  21 Dec 2026'));
    expect(tdc.maxLines, 1);
    await tester.tap(find.text('Previous feedback (1)'));
    await tester.pumpAndSettle();
    expect(find.text('Initial comment'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.add_comment_outlined));
    await tester.pumpAndSettle();
    expect(find.text('Work allocation password'), findsNothing);
    await tester.enterText(find.byType(TextFormField), 'Completed today');
    await tester.pumpAndSettle();
    expect(find.text('Completed today'), findsNWidgets(2));
    await tester.tap(find.text('Save feedback'));
    await tester.pumpAndSettle();
    expect(api.saved, 'Completed today');
    expect(api.authorized, isNull);
    expect(find.text('Completed today'), findsOneWidget);
    await tester.tap(find.byTooltip('Work actions').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit work'));
    await tester.pumpAndSettle();
    expect(find.text('Work allocation password'), findsOneWidget);
    await tester.enterText(find.byType(TextField).last, 'invalid');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(api.authorized, 'invalid');
    expect(find.text('Incorrect password'), findsOneWidget);
    expect(find.text('Save work'), findsNothing);
  });
}
