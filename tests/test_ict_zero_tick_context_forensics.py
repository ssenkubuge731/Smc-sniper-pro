import unittest
from ict_zero_tick_context_forensics import tick_context

class ZeroTickContextTests(unittest.TestCase):
    def test_returns_nearest_ticks_around_empty_minute(self):
        ticks=[
            {"timestamp":59000,"bid":2000.0,"ask":2000.5},
            {"timestamp":121000,"bid":2001.0,"ask":2001.5},
            {"timestamp":180000,"bid":2002.0,"ask":2002.5},
        ]
        result=tick_context(ticks,60000)
        self.assertEqual(result["previousTick"]["bid"],2000.0)
        self.assertEqual(result["nextTick"]["bid"],2001.0)
        self.assertEqual(result["secondsFromPreviousTick"],1.0)
        self.assertEqual(result["secondsToNextTick"],1.0)

    def test_rejects_minute_that_contains_ticks(self):
        with self.assertRaisesRegex(ValueError,"MINUTE_CONTAINS_DIRECT_TICKS"):
            tick_context([{"timestamp":60000,"bid":2000.0,"ask":2000.5}],60000)

    def test_reports_missing_hour_edge_context(self):
        result=tick_context([{"timestamp":61000,"bid":2000.0,"ask":2000.5}],0)
        self.assertIsNone(result["previousTick"])
        self.assertEqual(result["nextTick"]["bid"],2000.0)

if __name__=="__main__": unittest.main()
