package com.aitrackingsystem.shared

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** The iPhone lets an Android phone in, too: it checks the same proofs, with Apple's own functions. Two chains of made-up makers (FakeMaker). */
class SignedByTest {
    private class Made(val root: String, val key: String, val chain: List<String>)

    private val ec = Made(
        "8d2a90ce2fd094d37db47b31ef224044afe24f677235f2b270e39e540488665b",
        "BAc4070wnnlXFvNldG_cRSyxS8KjXHFAX01YIPX30sq-6vknS_X7zxMieCEztoDxSK6MiMlY7szIIFDg7MuoTXs",
        listOf(
            "MIICGDCCAb6gAwIBAgIBATAKBggqhkjOPQQDAjAQMQ4wDAYDVQQDDAViYXRjaDAeFw0yNTAxMDEwMDAwMDBaFw00NTAxMDEwMDAwMDBaMA4xDDAKBgNVBAMMA2tleTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABAc4070wnnlXFvNldG_cRSyxS8KjXHFAX01YIPX30sq-6vknS_X7zxMieCEztoDxSK6MiMlY7szIIFDg7MuoTXujggEJMIIBBTCCAQEGCisGAQQB1nkCAREEgfIwge8CAgGQCgEBAgIBkAoBAQQbYWl0cmFjay12YXVsdC1rZXktdjEKc3Ryb25nBAAwVL-FPQMCAQG_hUVJBEcwRTEfMB0EGGNvbS5haXRyYWNraW5nc3lzdGVtLmFwcAIBATEiBCAHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBzBqoQUxAwIBAqIDAgEDv4N4AwIBAr-FPgMCAQC_hUBMMEoEIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQH_CgEABCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAKBggqhkjOPQQDAgNIADBFAiEA8CVuDb4YBb-DRj6B3OcdShOMTu1ROPFmRYOzC_CW3wICIBfPR4HOXIjXVHSh3nMlCwc0f7w2qbzG-mM-4ANQ0g_1",
            "MIIBQDCBx6ADAgECAgEBMAoGCCqGSM49BAMDMA8xDTALBgNVBAMMBHJvb3QwHhcNMjUwMTAxMDAwMDAwWhcNNDUwMTAxMDAwMDAwWjAQMQ4wDAYDVQQDDAViYXRjaDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABMwnfMhu1gZl6T6pDUnFGPjndG2EKkvcKKWTzKsrB50rKJudWya6vjDlUEc7Q8tUaVUSK2VGK1INs_Sx4rCFMDSjEzARMA8GA1UdEwEB_wQFMAMBAf8wCgYIKoZIzj0EAwMDaAAwZQIxANVk_0-pjwsSGrpyT_OTKwmMrtRmHeZiiebk12jL456Si0qiZ98Udrn5sodnsmtSDQIwFeuN16fmkXwUumUR5SbKsORoTq6XmKpel9BreWXa-GrT6Q3Ji_uIJr49WneCxiiT",
            "MIIBWzCB46ADAgECAgEBMAoGCCqGSM49BAMDMA8xDTALBgNVBAMMBHJvb3QwHhcNMjUwMTAxMDAwMDAwWhcNNDUwMTAxMDAwMDAwWjAPMQ0wCwYDVQQDDARyb290MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAETlgA4z8a_XrDlzH3Dqg8aHox24rah1PhkQfno0IpbIUPQa4TxW_yMavUhA_gMQk87Bgc_XvgXZuUmycZzyI0qDPy3nqpYY6Kd7ZXUPoLd0JI4JG6MaOK_-7JRdGytglBoxMwETAPBgNVHRMBAf8EBTADAQH_MAoGCCqGSM49BAMDA2cAMGQCMEcJ8pJf4hdFVCllMO-erhkXo-ytTxIW2EvZIOj6GPOOUxlVZsyiwxzkvSbQKsi6TQIwRVjm26ZSUDpyHkcIh7mUON7Bw4rzmi8LHQRjguWIiRtgR4ryF1TNMI6haDerjJQn",
        ),
    )
    private val rsa = Made(
        "1673029a3e24af39b4f017fff907e1094218c2347fc2760b0b279e92b707a979",
        "BAc4070wnnlXFvNldG_cRSyxS8KjXHFAX01YIPX30sq-6vknS_X7zxMieCEztoDxSK6MiMlY7szIIFDg7MuoTXs",
        listOf(
            "MIICGDCCAb6gAwIBAgIBATAKBggqhkjOPQQDAjAQMQ4wDAYDVQQDDAViYXRjaDAeFw0yNTAxMDEwMDAwMDBaFw00NTAxMDEwMDAwMDBaMA4xDDAKBgNVBAMMA2tleTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABAc4070wnnlXFvNldG_cRSyxS8KjXHFAX01YIPX30sq-6vknS_X7zxMieCEztoDxSK6MiMlY7szIIFDg7MuoTXujggEJMIIBBTCCAQEGCisGAQQB1nkCAREEgfIwge8CAgGQCgEBAgIBkAoBAQQbYWl0cmFjay12YXVsdC1rZXktdjEKc3Ryb25nBAAwVL-FPQMCAQG_hUVJBEcwRTEfMB0EGGNvbS5haXRyYWNraW5nc3lzdGVtLmFwcAIBATEiBCAHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBzBqoQUxAwIBAqIDAgEDv4N4AwIBAr-FPgMCAQC_hUBMMEoEIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQH_CgEABCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAKBggqhkjOPQQDAgNIADBFAiEAkBxe2JtV-NPG56G6PndDAMzSQ6wBnvUuK91vmNQlrf0CIFWuhX6GCEO4nIC90zxY-hB6K4GPRE_huwTMT85G6sK8",
            "MIIB4TCByqADAgECAgEBMA0GCSqGSIb3DQEBCwUAMA8xDTALBgNVBAMMBHJvb3QwHhcNMjUwMTAxMDAwMDAwWhcNNDUwMTAxMDAwMDAwWjAQMQ4wDAYDVQQDDAViYXRjaDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABO_RqgZ2_2K9H91vsHxkQYxuAgCym_SPZwkPcs_me32lgE74OQ-AKCWEmkZQ1ScyoRPj-7KGT8ZdapNIrWbwMQOjEzARMA8GA1UdEwEB_wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAMleVFjwGOjPe-vjC96bc8foXUzBgqSxfIqz7TTyfIDQjvlCLQzEcIS_A0ZXpqMnZICLRIOYU2bx2zGfKsSfEK-ZSPZduhAbYJXZaGr7ILQqODcsQ2WU4J_HiVE-w1Tsvd2ESOAjBbKFNycBpBeDlHvVZhAsRIfWAOcme6sLK_eoVrr8KZayhdT0G_RlFmI6dUCvC6Q-zJq8V_XeGnTfpNXzC_JSWLOTYUWjNVIwghE1xwHYdUkT8YkohOuZtItLvBDlnOBVcxXwr-FhGhSAXCn-NcboWFxChwhS6Zr5nXWbCVX8EcbGl66TNTaE-OZrWlueBLvsTttdiz2typXvBxo",
            "MIICrDCCAZSgAwIBAgIBATANBgkqhkiG9w0BAQsFADAPMQ0wCwYDVQQDDARyb290MB4XDTI1MDEwMTAwMDAwMFoXDTQ1MDEwMTAwMDAwMFowDzENMAsGA1UEAwwEcm9vdDCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBAMrpZAFtCIXP67Ts7ptcXhuuyRi7X-QwNF8d9G8i1dQI4gOeftUzNt5ah33WBs6OVGcd3LIg-Q3fBwiGnVAeNtD8Lr0lfxVaReNKXwXh_OEhSplZHeoPj_x0QN4wuwnEkgNVWiKtZJp2ytUKaDP07g14lIQyHdy2mAPN_x4d8kcXVSuKHlSnV8jdnHTdrJGBLnB82qvj7QigC7K9Y6p-7MFuXsxRgjrr4sjSNNExjKAYGqthHTkdzEsCWzKLbjp2XAL2_1W0fLXCYJS38xEGF1qzbdqXpFuu6HIV1oWBGeJNIMnPOyXDSzCJFG2Auqp0OpN7QuAc4K4gkKSdcVX6-B0CAwEAAaMTMBEwDwYDVR0TAQH_BAUwAwEB_zANBgkqhkiG9w0BAQsFAAOCAQEANpRkxI0SUEOHCFxqH3foZ7r6btuATd3O7xQqKpJWgBTdROZlZ0t5AaYDQvsnJJcfiCh71ylQb6BnkWA37rLBkShoBnYan6yJP0vJON7TidCTPQ7n4seWlY33gK5xUXtRPkonWT-eh9srElJyrWYZWpLVDD8tGBVqw65vngF7l3IrYrklb0vLWhhqKqAsox74KF5hxp0UkRLkkWXnR37xa4FbzUVseU6GLlEW-h5xv3hEdb8BziQwyWc-aY7S21IUq3APQVwPd3Cb_ukyrHhEWCy2vESqEJodSFG0y2HzOZvqTNNa-3l4JNjl1IvkZapMKqavBlIvJQ1WagN4vX0SqA",
        ),
    )

    private fun Made.wrong(chain: List<String> = this.chain, root: String = this.root) = KeyProofs(setOf(root)).wrong(chain, jwkOf(Base64Url.decode(key)), ProvenKey.Strong, null)

    @Test
    fun bothKindsOfChainsAreChecked() {
        for (m in listOf(ec, rsa)) {
            assertNull(m.wrong())
            assertEquals(ProofProblem.Root, m.wrong(root = KeyProofs.GOOGLE.first()))
            // One bit of each signature.
            for (n in m.chain.indices) {
                val bad = Base64Url.decode(m.chain[n]).also { it[it.size - 1] = (it[it.size - 1].toInt() xor 1).toByte() }
                assertEquals(ProofProblem.Chain, m.wrong(m.chain.mapIndexed { i, c -> if (i == n) Base64Url.encode(bad) else c }), "$n")
            }
        }
        // The one's key under the other's maker.
        assertEquals(ProofProblem.Chain, ec.wrong(listOf(ec.chain[0]) + rsa.chain.drop(1)))
    }
}
