import datetime as dt, lzma, struct, unittest
from ict_dukascopy_direct_feed_crosscheck import decode_bi5, aggregate_ticks, same_bar
class CrosscheckTests(unittest.TestCase):
    def test_decodes_tick_record_and_hour_offset(self):
        raw=lzma.compress(struct.pack(">IIIff",1234,2050123,2050001,1.0,2.0),format=lzma.FORMAT_ALONE)
        ticks=decode_bi5(raw,1700000000000)
        self.assertEqual(ticks[0]["timestamp"],1700000001234)
        self.assertEqual(ticks[0]["ask"],2050.123)
        self.assertEqual(ticks[0]["bid"],2050.001)
    def test_rejects_malformed_record_length(self):
        raw=lzma.compress(b"bad",format=lzma.FORMAT_ALONE)
        with self.assertRaisesRegex(ValueError,"NOT_MULTIPLE"):
            decode_bi5(raw,0)
    def test_rejects_crossed_market(self):
        raw=lzma.compress(struct.pack(">IIIff",0,2000,2001,1.0,1.0),format=lzma.FORMAT_ALONE)
        with self.assertRaisesRegex(ValueError,"INVALID_TICK"):
            decode_bi5(raw,0)
    def test_aggregates_bid_and_ask_ohlc_by_utc_minute(self):
        ticks=[{"timestamp":60000,"bid":2000.0,"ask":2000.5},{"timestamp":61000,"bid":2001.0,"ask":2001.5},{"timestamp":119999,"bid":1999.0,"ask":1999.5}]
        bars=aggregate_ticks(ticks)
        self.assertEqual(bars[60000]["bid"],{"open":2000.0,"high":2001.0,"low":1999.0,"close":1999.0})
        self.assertEqual(bars[60000]["ask"],{"open":2000.5,"high":2001.5,"low":1999.5,"close":1999.5})
        self.assertEqual(bars[60000]["tickCount"],3)
    def test_exact_ohlc_comparison_rounds_to_three_decimals(self):
        self.assertTrue(same_bar({"open":1.0001,"high":1.0002,"low":1.0000,"close":1.0001},{"open":1.000,"high":1.000,"low":1.000,"close":1.000}))
if __name__=="__main__": unittest.main()
