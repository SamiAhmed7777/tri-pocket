// Test-only process. Only synthetic phrases passed on stdin, no wallet files.
#include "hdwallet.h"
#include <secp256k1.h>
#include <openssl/crypto.h>
#include <iostream>
#include <cstdio>

int main() {
    std::string words, phrase;
    if (!std::getline(std::cin, words)) return 1;
    if (words == "generate") {
        std::cout << hd::GenerateMnemonic(256);
        return 0;
    }
    unsigned int coin, index;
    if (!std::getline(std::cin, phrase) || !(std::cin >> coin >> index) ||
        !hd::CheckMnemonic(words) || (coin != 2223 && coin != 2222)) return 2;
    unsigned char key[32], encoded[33];
    bool valid = coin == 2223 ? hd::DeriveTriangles(words, phrase, 0, 0, index, key)
        : hd::DeriveTrianglesLegacy2222(words, phrase, 0, 0, index, key);
    if (!valid) return 3;
    auto ctx = secp256k1_context_create(SECP256K1_CONTEXT_SIGN);
    secp256k1_pubkey pub;
    const int ok = secp256k1_ec_pubkey_create(ctx, &pub, key);
    OPENSSL_cleanse(key, sizeof(key));
    size_t len = sizeof(encoded);
    if (!ok || !secp256k1_ec_pubkey_serialize(ctx, encoded, &len, &pub, SECP256K1_EC_COMPRESSED)) return 4;
    secp256k1_context_destroy(ctx);
    for (auto byte : encoded) std::printf("%02x", static_cast<unsigned int>(byte));
}
