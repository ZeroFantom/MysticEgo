import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("assetlinks", pathlib.Path(__file__).with_name("prepare-passkey-assetlinks.py"))
assetlinks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(assetlinks)


class AssetLinksTest(unittest.TestCase):
    def test_exact_signer_and_minimal_relation(self):
        value = "AB" * 32
        result = assetlinks.statement(assetlinks.PACKAGE, value, value)
        self.assertEqual(result[0]["relation"], ["delegate_permission/common.get_login_creds"])
        self.assertEqual(result[0]["target"]["sha256_cert_fingerprints"], [":".join(["AB"] * 32)])

    def test_wrong_package_and_fingerprint(self):
        for package, actual, expected in [
            (assetlinks.PACKAGE + ".debug", "A"*64, "A"*64),
            (assetlinks.PACKAGE, "B"*64, "A"*64),
            (assetlinks.PACKAGE, "a"*64, "a"*64),
            (assetlinks.PACKAGE, "", ""),
        ]:
            with self.subTest(package=package, actual=actual):
                with self.assertRaises(ValueError):
                    assetlinks.statement(package, actual, expected)


if __name__ == "__main__":
    unittest.main()
