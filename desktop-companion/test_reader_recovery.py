import copy
import tempfile
import unittest
from pathlib import Path
from rp.automatic import scope, same_scope, family_for
from rp.history_library import HistoryLibrary
from rp.store import Store


class ParcelScopeTests(unittest.TestCase):
    def test_ireps_advertising_categories_use_publicity_rules(self):
        for category in ['Advertising - On Station Premise (Digital)', 'Advertisement', 'Publicity']:
            self.assertEqual(family_for({'category':category}),'Publicity')
    def lot(self):
        lot = '12509-SLR-F1-SMVB-GHY-26-1'
        return dict(lot=lot, category='Parcel-SLR', rate_unit='Per Trip Licensing Fee',
                    lot_details=dict(lot=lot, source='https://www.ireps.gov.in/epsr/commAuction/viewLotAftCatPub.do',
                        asset='12509-SLR-F1-SMVB-GHY', category='Parcel-SLR', description='3.9 ton FSLR SMVB-GHY',
                        location='', duration='3 Years', escalation=['no', '-', '-'], priority='no',
                        instructions='--', documents=['/ireps/upload/conditions.pdf'], trips='471',
                        unit='Per Trip Licensing Fee'))

    def test_train_parcel_does_not_require_station_location(self):
        self.assertTrue(scope(self.lot()))

    def test_station_assets_still_require_location(self):
        lot=self.lot(); lot['category']='Parking - Mixed'
        self.assertFalse(scope(lot))

    def test_missing_asset_unit_terms_or_trips_still_block(self):
        for field in ['asset', 'duration', 'category', 'description', 'priority', 'trips']:
            lot=self.lot(); lot['lot_details'][field]=''
            self.assertFalse(scope(lot),field)
        for field,value in [('lot','ANOTHER-LOT'),('unit','Annual Licensing Fee'),('documents_unreadable',True),('source','https://evil.example/lot')]:
            lot=self.lot(); lot['lot_details'][field]=value
            self.assertFalse(scope(lot),field)

    def test_changed_route_compartment_or_trips_do_not_match(self):
        lot=self.lot(); current=scope(lot)
        for field,value in [('asset','12509-SLR-R1-SMVB-GHY'),('asset','12509-SLR-F1-SMVB-OTHER'),('trips','472')]:
            previous=copy.deepcopy(current); previous[field]=value
            self.assertFalse(same_scope(current,previous,lot,lot,'Parcel'))


class BidRetryHistoryTests(unittest.TestCase):
    def test_pending_bid_evidence_is_retried_and_survives_metadata_refresh(self):
        with tempfile.TemporaryDirectory() as temp:
            lib=HistoryLibrary(Store(Path(temp)/'history.sqlite'))
            row=dict(catalogue='SBC-TEST', lot='EXACT-LOT', date='2026-12-01', outcome='Sold',
                     source='https://www.ireps.gov.in/epsr/catalogue',rate_unit='Annual Licensing Fee',
                     bid_details_pending=True,bid_details_unavailable='Temporary viewer failure',bid_read_attempts=2)
            scan=lib.start_scan('2026-01-01','2026-12-15')
            lib.save_catalogue(scan,'SBC-TEST','v1',[row])
            lot=dict(lot='EXACT-LOT',start='2026-12-23')
            self.assertEqual(lib.bid_enrichment_plan([lot])['force_catalogues'],['SBC-TEST'])
            metadata={k:v for k,v in row.items() if not k.startswith('bid_')}
            lib.save_catalogue(scan,'SBC-TEST','v2',[metadata])
            self.assertEqual(lib.bid_enrichment_plan([lot])['force_catalogues'],['SBC-TEST'])
            lib.save_catalogue(scan,'SBC-TEST','v3',[dict(metadata,bid_rate=42000,bid_rows=[{'Bid Rate':'42000'}])])
            self.assertEqual(lib.bid_enrichment_plan([lot])['force_catalogues'],[])


if __name__=='__main__':
    unittest.main()
