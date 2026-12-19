import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rail_inspect/data/local/app_database.dart';
import 'package:rail_inspect/data/remote/mobile_api.dart';
import 'package:rail_inspect/features/contracts/contract_detail_screen.dart';
import 'package:rail_inspect/features/contracts/contracts_screen.dart';

final catering = <String, dynamic>{
  'unit_no': 'SBC-01',
  'type_of_unit': 'Stall',
  'unit_status': 'Operational',
  'station_code': 'SBC',
  'licensee_name': 'Example licensee',
  'pegged_location': 'Platform 1 near the main entrance',
  'license_fee': 123456,
  'contract_from': '2026-01-01',
  'remarks': 'Complete remarks for this contract.',
};
final publicity = <String, dynamic>{
  'contract_id': 42,
  'contract_name': 'Station advertising',
  'status': 'running',
  'contractor': {'legal_name': 'Example advertiser'},
  'financials': {'annual_license_fee': 123456, 'quarterly_license_fee': null},
  'payments': [
    {'amount_paid': 5000, 'payment_reference': 'PAY-42'},
  ],
  'assets': [
    {'station_code': 'SBC', 'asset_name': 'Entrance display'},
  ],
};

class FakeApi extends MobileApi {
  bool fail = false;
  int calls = 0;
  @override
  Future<Map<String, dynamic>> contractDetail(int id) async {
    expect(id, 42);
    calls++;
    if (fail) throw Exception('Offline');
    return publicity;
  }
}

class FakeDatabase extends AppDatabase {
  @override
  Future<String?> metadata(String key) async => null;
  @override
  Future<List<Map<String, dynamic>>> cateringUnits() async => [catering];
}

Future<void> reveal(WidgetTester tester, String text) async {
  await tester.scrollUntilVisible(
    find.text(text),
    450,
    scrollable: find.byType(Scrollable).first,
    maxScrolls: 60,
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('catering card opens full details and returns to list', (
    tester,
  ) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [databaseProvider.overrideWithValue(FakeDatabase())],
        child: const MaterialApp(home: Scaffold(body: ContractsScreen())),
      ),
    );
    await tester.pumpAndSettle();
    await reveal(tester, 'View full details');
    await tester.tap(find.text('View full details'));
    await tester.pumpAndSettle();
    expect(find.byType(ContractDetailScreen), findsOneWidget);
    expect(find.text('Unit and location'), findsOneWidget);
    await reveal(tester, 'Platform 1 near the main entrance');
    await reveal(tester, '₹1,23,456.00');
    await reveal(tester, catering['remarks'] as String);
    expect(tester.takeException(), isNull);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.byType(ContractsScreen), findsOneWidget);
    expect(find.byType(ContractDetailScreen), findsNothing);
  });
  testWidgets('publicity refresh includes financials and recorded payments', (
    tester,
  ) async {
    final api = FakeApi();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileApiProvider.overrideWithValue(api)],
        child: const MaterialApp(
          home: ContractDetailScreen(
            record: {'contract_id': 42, 'contract_name': 'Saved title'},
            isPublicity: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(api.calls, 1);
    expect(find.text('Station advertising'), findsWidgets);
    await reveal(tester, '₹1,23,456.00');
    await reveal(tester, 'Quarterly License Fee');
    expect(find.text('Not recorded'), findsWidgets);
    await reveal(tester, 'Entrance display');
    await reveal(tester, 'PAY-42');
    expect(find.text('₹5,000.00'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('offline publicity keeps saved record and supports retry', (
    tester,
  ) async {
    final api = FakeApi()..fail = true;
    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileApiProvider.overrideWithValue(api)],
        child: const MaterialApp(
          home: ContractDetailScreen(
            record: {'contract_id': 42, 'contract_name': 'Saved title'},
            isPublicity: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Saved title'), findsWidgets);
    expect(find.textContaining('Showing the saved record'), findsOneWidget);
    api.fail = false;
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(api.calls, 2);
    expect(find.text('Saved title'), findsNothing);
    expect(find.text('Station advertising'), findsWidgets);
    expect(find.text('Retry'), findsNothing);
  });
}
