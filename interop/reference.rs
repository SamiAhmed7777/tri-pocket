#[path = "../reference-tri7/src/seed.rs"]
#[allow(dead_code)]
mod seed;
use std::io::{self, BufRead};
use secp256k1::{Secp256k1, SecretKey, PublicKey};
use zeroize::Zeroize;

fn main() {
    let mut lines = io::stdin().lock().lines().map(Result::unwrap);
    let words = lines.next().unwrap();
    if words == "generate" {
        print!("{}", seed::generate_mnemonic_24().unwrap());
        return;
    }
    assert!(seed::check_mnemonic(&words));
    let phrase = lines.next().unwrap();
    let coin: u32 = lines.next().unwrap().parse().unwrap();
    let index: u32 = lines.next().unwrap().parse().unwrap();
    let mut bytes = match coin {
        2223 => seed::derive_triangles(&words, &phrase, 0, 0, index),
        2222 => seed::derive_triangles_legacy_2222(&words, &phrase, 0, 0, index),
        _ => panic!("unsupported coin"),
    }.unwrap();
    let key = SecretKey::from_slice(&bytes).unwrap();
    bytes.zeroize();
    let public = PublicKey::from_secret_key(&Secp256k1::new(), &key);
    for b in public.serialize() { print!("{:02x}", b); }
}
