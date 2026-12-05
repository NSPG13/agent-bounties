// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import "../src/CoinflowBountyCheckout.sol";
import {ISP1VerifierWithHash} from "../src/ISP1Verifier.sol";

struct VmCompetitionLog {
    bytes32[] topics;
    bytes data;
    address emitter;
}

interface VmCompetitionV2 {
    function chainId(uint256 newChainId) external;
    function addr(uint256 privateKey) external returns (address);
    function etch(address target, bytes calldata code) external;
    function pauseGasMetering() external;
    function prank(address sender) external;
    function resumeGasMetering() external;
    function recordLogs() external;
    function getRecordedLogs() external returns (VmCompetitionLog[] memory);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function warp(uint256 timestamp) external;
}

contract CompetitionV2Token {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => mapping(bytes32 => bool)) public authorizationUsed;
    bool public skipTransferFrom;

    function setSkipTransferFrom(bool value) external {
        skipTransferFrom = value;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        if (skipTransferFrom) return true;
        require(balanceOf[from] >= amount, "balance");
        require(allowance[from][msg.sender] >= amount, "allowance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferWithAuthorization(
        address from,
        address to,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8,
        bytes32,
        bytes32
    ) external {
        require(block.timestamp > validAfter && block.timestamp < validBefore, "authorization timing");
        require(!authorizationUsed[from][nonce], "authorization used");
        require(balanceOf[from] >= amount, "balance");
        authorizationUsed[from][nonce] = true;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

abstract contract CompetitionV2Verifier is ISP1VerifierWithHash {
    bytes32 public acceptedProofHash;

    function setAcceptedProof(bytes calldata proof) external {
        acceptedProofHash = keccak256(proof);
    }

    function verifyProof(bytes32 programVKey, bytes calldata publicValues, bytes calldata proofBytes) external view {
        require(programVKey != bytes32(0), "vkey zero");
        require(publicValues.length > 0, "journal empty");
        require(keccak256(proofBytes) == acceptedProofHash, "invalid proof");
    }
}

contract CompetitionV2Groth16Verifier is CompetitionV2Verifier {
    function VERIFIER_HASH() external pure returns (bytes32) {
        return 0x4388a21c00000000000000000000000000000000000000000000000000000001;
    }
}

contract CompetitionV2PlonkVerifier is CompetitionV2Verifier {
    function VERIFIER_HASH() external pure returns (bytes32) {
        return 0x5a093a2f00000000000000000000000000000000000000000000000000000001;
    }
}

contract CompetitionV2Actor {
    function approve(CompetitionV2Token token, address spender, uint256 amount) external {
        token.approve(spender, amount);
    }

    function fund(OpenCompetitionBountyV2Beta3 bounty, uint256 amount, bytes32 riskHash) external {
        bounty.fund(amount, riskHash);
    }

    function submit(OpenCompetitionBountyV2Beta3 bounty, bytes calldata journal, bytes calldata proof) external {
        bounty.submitProof(journal, proof);
    }
}

contract CompetitionV2Signer1271 is IERC1271 {
    bytes32 public acceptedDigest;

    function setAcceptedDigest(bytes32 digest) external {
        acceptedDigest = digest;
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        return digest == acceptedDigest && signature.length > 0 ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

contract CompetitionV2ReturnBombSigner {
    fallback() external {
        assembly ("memory-safe") {
            mstore(0, shl(224, 0x1626ba7e))
            return(0, 65536)
        }
    }
}

contract OpenCompetitionBountyV2Beta3Test {
    VmCompetitionV2 constant vm = VmCompetitionV2(address(uint160(uint256(keccak256("hevm cheat code")))));

    bytes constant GROTH16_PROOF = hex"4388a21c01020304";
    bytes constant PLONK_PROOF = hex"5a093a2f01020304";
    bytes32 constant PROGRAM_VKEY = keccak256("public-vector-metric-v1-vkey");
    bytes32 constant SOURCE_HASH = keccak256("public-vector-metric-v1-source");
    bytes32 constant ELF_HASH = keccak256("public-vector-metric-v1-elf");
    bytes32 constant JOURNAL_SCHEMA_HASH = keccak256("open-competition-v2-journal-schema");
    bytes32 constant METRIC_PROGRAM_HASH = keccak256("public-vector-metric-v1");
    bytes32 constant EXECUTION_POLICY_HASH = keccak256("execution-policy");
    bytes32 constant VERIFICATION_POLICY_HASH = keccak256("verification-policy");
    bytes32 constant SETTLEMENT_POLICY_HASH = keccak256("settlement-policy");
    bytes32 constant BETA_RISK_HASH = keccak256("open-competition-v2-beta3-risk");
    bytes32 constant SUBMISSION_HASH = keccak256("submission");
    bytes32 constant EVIDENCE_HASH = keccak256("evidence");
    uint256 constant SOLVER_REWARD = 1_000_000;
    uint256 constant KEEPER_REWARD = 50_000;

    CompetitionV2Token token;
    CompetitionV2Groth16Verifier groth16Verifier;
    CompetitionV2PlonkVerifier plonkVerifier;
    OpenCompetitionBountyFactoryV2Beta3 factory;
    CompetitionV2Actor solverA;
    CompetitionV2Actor solverB;
    CompetitionV2Actor solverC;
    CompetitionV2Actor funder;
    uint256 creationNonce;

    function setUp() public {
        token = new CompetitionV2Token();
        groth16Verifier = new CompetitionV2Groth16Verifier();
        plonkVerifier = new CompetitionV2PlonkVerifier();
        groth16Verifier.setAcceptedProof(GROTH16_PROOF);
        plonkVerifier.setAcceptedProof(PLONK_PROOF);
        factory = new OpenCompetitionBountyFactoryV2Beta3(
            address(token),
            address(groth16Verifier),
            groth16Verifier.VERIFIER_HASH(),
            address(groth16Verifier).codehash,
            address(plonkVerifier),
            plonkVerifier.VERIFIER_HASH(),
            address(plonkVerifier).codehash
        );
        solverA = new CompetitionV2Actor();
        solverB = new CompetitionV2Actor();
        solverC = new CompetitionV2Actor();
        funder = new CompetitionV2Actor();
        token.mint(address(this), 100_000_000_000);
        token.mint(address(funder), 100_000_000_000);
    }

    address private constant CARD_PAYER = address(0xca4d);
    address private constant FEE_RECIPIENT = address(0xfee);

    function _cardFixture(OpenCompetitionBountyV2Beta3.WinnerMode mode)
        private
        returns (CoinflowBountyCheckout checkout, OpenCompetitionBountyV2Beta3 bounty)
    {
        vm.chainId(84532);
        address usdc = factory.BASE_SEPOLIA_USDC();
        vm.etch(usdc, address(token).code);
        token = CompetitionV2Token(usdc);
        factory = new OpenCompetitionBountyFactoryV2Beta3(
            usdc,
            address(groth16Verifier),
            groth16Verifier.VERIFIER_HASH(),
            address(groth16Verifier).codehash,
            address(plonkVerifier),
            plonkVerifier.VERIFIER_HASH(),
            address(plonkVerifier).codehash
        );
        checkout = new CoinflowBountyCheckout(factory, new AgentBountyFactoryV2(usdc, 750, FEE_RECIPIENT), CARD_PAYER);
        bounty = _createPartiallyFunded(
            0, mode, OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter, 10, factory.PROOF_SYSTEM_GROTH16()
        );
        token.mint(CARD_PAYER, 1_130_000);
        vm.prank(CARD_PAYER);
        token.approve(address(checkout), 1_130_000);
    }

    function _team(CoinflowBountyCheckout checkout, OpenCompetitionBountyV2Beta3 bounty)
        private
        returns (CompetitionTeamEntry)
    {
        address[] memory recipients = new address[](2);
        recipients[0] = address(solverB);
        recipients[1] = address(solverC);
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 625_001;
        amounts[1] = 374_999;
        return CompetitionTeamEntry(checkout.createTeam(bounty, recipients, amounts));
    }

    function _cardPay(CoinflowBountyCheckout checkout, OpenCompetitionBountyV2Beta3 bounty) private {
        (address buyer,,, uint256 fee, uint256 total, uint256 cents) = checkout.quote(bounty);
        require(buyer == address(this) && fee == 75_000 && total == 1_125_000 && cents == 113, "card quote");
        vm.prank(CARD_PAYER);
        checkout.fundBounty(buyer, bounty, total, BETA_RISK_HASH);
        require(token.balanceOf(buyer) == 5_000 && token.balanceOf(CARD_PAYER) == 0, "sub-cent change");
        require(
            token.balanceOf(address(bounty)) == SOLVER_REWARD + KEEPER_REWARD && token.balanceOf(FEE_RECIPIENT) == 0,
            "escrow funding"
        );
    }

    function testCardBestScoreTeamCompetesWithSoloAndPaysFixedShares() public {
        (CoinflowBountyCheckout checkout, OpenCompetitionBountyV2Beta3 bounty) =
            _cardFixture(OpenCompetitionBountyV2Beta3.WinnerMode.BestScore);
        _cardPay(checkout, bounty);
        CompetitionTeamEntry team = _team(checkout, bounty);
        solverA.submit(bounty, _journal(bounty, address(solverA), 1, 12, true), GROTH16_PROOF);
        bytes memory entry = _journal(bounty, address(team), 1, 20, true);
        vm.prank(address(solverB));
        team.submitProof(entry, GROTH16_PROOF);
        require(bounty.acceptedSequence() == 2 && bounty.leader() == address(team), "entries must compete");
        (bool early,) = address(team).call(abi.encodeCall(team.pay, (address(solverB))));
        require(!early && token.balanceOf(address(solverB)) == 0, "early payout");
        vm.warp(uint256(bounty.proofDeadline()) + 1);
        bounty.finalizeBestScore();
        require(bounty.winner() == address(team) && token.balanceOf(address(solverA)) == 0, "wrong winner");
        team.pay(address(solverC));
        team.payAll();
        team.payAll();
        require(
            token.balanceOf(address(solverB)) == 625_001 && token.balanceOf(address(solverC)) == 374_999, "wrong shares"
        );
        require(token.balanceOf(address(team)) == 0, "retained reward");
        CardBountyContribution receipt = CardBountyContribution(checkout.contributionFor(address(bounty)));
        receipt.reconcile();
        receipt.reconcile();
        require(token.balanceOf(FEE_RECIPIENT) == 75_000, "fee must be paid once");
    }

    function testCardFirstProvenTeamCannotChangePayoutOrClaimOnFailedTest() public {
        (CoinflowBountyCheckout checkout, OpenCompetitionBountyV2Beta3 bounty) =
            _cardFixture(OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven);
        _cardPay(checkout, bounty);
        CompetitionTeamEntry team = _team(checkout, bounty);
        bytes memory failed = _journal(bounty, address(team), 1, 12, false);
        vm.prank(address(solverC));
        _requireRevertSelector(
            address(team),
            abi.encodeCall(team.submitProof, (failed, GROTH16_PROOF)),
            OpenCompetitionBountyV2Beta3.V2JournalReportedFailure.selector
        );
        bytes memory valid = _journal(bounty, address(team), 1, 12, true);
        vm.prank(address(solverC));
        _requireRevertSelector(
            address(team),
            abi.encodeCall(team.submitProof, (valid, hex"4388a21cff")),
            OpenCompetitionBountyV2Beta3.V2Sp1ProofInvalid.selector
        );
        (bool outsider,) = address(team).call(abi.encodeCall(team.submitProof, (valid, GROTH16_PROOF)));
        require(!outsider && bounty.winner() == address(0), "unapproved submission");
        vm.prank(address(solverC));
        team.submitProofAndPayAll(valid, GROTH16_PROOF);
        (bool redirect,) = address(team).call(abi.encodeCall(team.pay, (address(this))));
        require(!redirect && team.paid(address(solverC)) && team.paid(address(solverB)), "atomic payout");
        team.payAll();
        require(
            token.balanceOf(address(solverB)) == 625_001
                && token.balanceOf(address(solverC)) == 374_999 + KEEPER_REWARD,
            "keeper and shares"
        );
        require(token.balanceOf(address(team)) == 0, "unallocated funds");
    }

    function testCardSoloWinsOverTeamAndSecondEntryCannotCollect() public {
        (CoinflowBountyCheckout checkout, OpenCompetitionBountyV2Beta3 bounty) =
            _cardFixture(OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven);
        _cardPay(checkout, bounty);
        CompetitionTeamEntry team = _team(checkout, bounty);
        bytes memory later = _journal(bounty, address(team), 1, 20, true);
        solverA.submit(bounty, _journal(bounty, address(solverA), 1, 10, true), GROTH16_PROOF);
        vm.prank(address(solverB));
        _requireRevertSelector(
            address(team),
            abi.encodeCall(team.submitProof, (later, GROTH16_PROOF)),
            OpenCompetitionBountyV2Beta3.V2NotActive.selector
        );
        require(
            bounty.winner() == address(solverA) && token.balanceOf(address(solverA)) == SOLVER_REWARD + KEEPER_REWARD,
            "solo payout"
        );
        (bool paid,) = address(team).call(abi.encodeCall(team.payAll, ()));
        require(!paid && token.balanceOf(address(team)) == 0, "team must lose");
    }

    function testCardOrderChecksCallerBuyerRiskAmountAndRefundsExpiredCompetition() public {
        (CoinflowBountyCheckout checkout, OpenCompetitionBountyV2Beta3 bounty) =
            _cardFixture(OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven);
        bytes memory valid = abi.encodeCall(checkout.fundBounty, (address(this), bounty, 1_125_000, BETA_RISK_HASH));
        (bool ok,) = address(checkout).call(valid);
        require(!ok, "wrong payer");
        vm.prank(CARD_PAYER);
        (ok,) = address(checkout)
            .call(abi.encodeCall(checkout.fundBounty, (CARD_PAYER, bounty, 1_125_000, BETA_RISK_HASH)));
        require(!ok, "wrong buyer");
        vm.prank(CARD_PAYER);
        (ok,) = address(checkout)
            .call(abi.encodeCall(checkout.fundBounty, (address(this), bounty, 1_130_000, BETA_RISK_HASH)));
        require(!ok, "wrong price");
        vm.prank(CARD_PAYER);
        (ok,) =
            address(checkout).call(abi.encodeCall(checkout.fundBounty, (address(this), bounty, 1_125_000, bytes32(0))));
        require(!ok && token.balanceOf(CARD_PAYER) == 1_130_000, "wrong risk commitment");
        _cardPay(checkout, bounty);
        vm.prank(CARD_PAYER);
        (ok,) = address(checkout).call(valid);
        require(!ok, "replayed funding");
        vm.warp(uint256(bounty.proofDeadline()) + 1);
        vm.prank(address(solverC));
        bounty.expireCompetition();
        CardBountyContribution receipt = CardBountyContribution(checkout.contributionFor(address(bounty)));
        bounty.withdrawRefundFor(address(receipt));
        receipt.reconcile();
        receipt.reconcile();
        require(
            token.balanceOf(address(this)) == 1_080_000 && token.balanceOf(FEE_RECIPIENT) == 0, "refund and cent change"
        );
        require(token.balanceOf(address(solverC)) == KEEPER_REWARD, "expiry keeper");
    }

    function testCardBestScoreOneCallFinalizerAndInvalidTeamShares() public {
        (CoinflowBountyCheckout checkout, OpenCompetitionBountyV2Beta3 bounty) =
            _cardFixture(OpenCompetitionBountyV2Beta3.WinnerMode.BestScore);
        address[] memory recipients = new address[](2);
        uint256[] memory amounts = new uint256[](2);
        recipients[0] = address(solverB);
        recipients[1] = address(solverC);
        amounts[0] = SOLVER_REWARD - 2;
        amounts[1] = 1;
        (bool ok,) = address(checkout).call(abi.encodeCall(checkout.createTeam, (bounty, recipients, amounts)));
        require(!ok, "underallocated");
        amounts[0] += 1;
        recipients[1] = recipients[0];
        (ok,) = address(checkout).call(abi.encodeCall(checkout.createTeam, (bounty, recipients, amounts)));
        require(!ok, "duplicate recipient");
        recipients[1] = address(0);
        (ok,) = address(checkout).call(abi.encodeCall(checkout.createTeam, (bounty, recipients, amounts)));
        require(!ok, "zero recipient");
        CompetitionTeamEntry team = _team(checkout, bounty);
        _cardPay(checkout, bounty);
        bytes memory entry = _journal(bounty, address(team), 1, 20, true);
        vm.prank(address(solverB));
        team.submitProof(entry, GROTH16_PROOF);
        vm.warp(uint256(bounty.proofDeadline()) + 1);
        vm.prank(address(solverA));
        team.finalizeAndPayAll();
        require(
            token.balanceOf(address(solverA)) == KEEPER_REWARD && token.balanceOf(address(solverB)) == 625_001
                && token.balanceOf(address(solverC)) == 374_999,
            "atomic best-score distribution"
        );
    }

    function testCardTeamRelayBoundToMembersJournalAndSplit() public {
        (CoinflowBountyCheckout checkout, OpenCompetitionBountyV2Beta3 bounty) =
            _cardFixture(OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven);
        _cardPay(checkout, bounty);
        CompetitionTeamEntry team = _team(checkout, bounty);
        bytes memory journal = _journal(bounty, address(team), 3, 15, true);
        uint256 deadline = block.timestamp + 1 hours;
        _requireRevertSelector(
            address(bounty),
            abi.encodeCall(bounty.submitProofFor, (journal, GROTH16_PROOF, deadline, bytes(""))),
            OpenCompetitionBountyV2Beta3.V2SolverAuthInvalid.selector
        );
        vm.prank(address(solverB));
        team.authorizeEntry(3, keccak256(journal), keccak256(GROTH16_PROOF), deadline);
        vm.prank(address(solverA));
        bounty.submitProofFor(journal, GROTH16_PROOF, deadline, "");
        team.payAll();
        require(
            token.balanceOf(address(solverA)) == KEEPER_REWARD && token.balanceOf(address(solverB)) == 625_001
                && token.balanceOf(address(solverC)) == 374_999,
            "relay or team payout"
        );
    }

    function testFirstProvenPaysSolverAndProofSubmitterAtomically() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            10,
            factory.PROOF_SYSTEM_GROTH16()
        );
        bytes memory journal = _journal(bounty, address(solverA), 1, 10, true);

        solverA.submit(bounty, journal, _passingProof(bounty));

        require(bounty.competitionStatus() == OpenCompetitionBountyV2Beta3.CompetitionStatus.Settled, "not settled");
        require(bounty.winner() == address(solverA), "wrong winner");
        require(token.balanceOf(address(solverA)) == SOLVER_REWARD + KEEPER_REWARD, "payout mismatch");
        require(token.balanceOf(address(bounty)) == 0, "escrow retained USDC");
        require(bounty.fundedAmount() == 0, "funded accounting not cleared");
    }

    function testCanonicalCreationEventsPrecedeInitialFunding() public {
        vm.recordLogs();
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        VmCompetitionLog[] memory logs = vm.getRecordedLogs();
        bytes32 createdTopic = keccak256("CanonicalCompetitionCreatedV2(bytes32,address,address,bytes32,bytes32)");
        bytes32 fundingTopic = keccak256("FundingAddedV2(bytes32,address,uint256,uint256,uint256)");
        uint256 createdIndex = type(uint256).max;
        uint256 fundingIndex = type(uint256).max;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].topics.length == 0) continue;
            if (logs[i].emitter == address(factory) && logs[i].topics[0] == createdTopic) {
                createdIndex = i;
            }
            if (logs[i].emitter == address(bounty) && logs[i].topics[0] == fundingTopic) {
                fundingIndex = i;
            }
        }
        require(createdIndex != type(uint256).max, "canonical creation event missing");
        require(fundingIndex != type(uint256).max, "initial funding event missing");
        require(createdIndex < fundingIndex, "funding preceded canonical creation");
    }

    function testPooledBestScoreKeepsEarliestTieAndFinalizerReward() public {
        OpenCompetitionBountyV2Beta3 bounty = _createPartiallyFunded(
            400_000,
            OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            5,
            factory.PROOF_SYSTEM_PLONK()
        );
        funder.approve(token, address(bounty), 650_000);
        funder.fund(bounty, 650_000, BETA_RISK_HASH);
        require(bounty.contributions(address(this)) == 400_000, "creator pool weight");
        require(bounty.contributions(address(funder)) == 650_000, "funder pool weight");

        solverA.submit(bounty, _journal(bounty, address(solverA), 1, 10, true), _passingProof(bounty));
        solverB.submit(bounty, _journal(bounty, address(solverB), 1, 15, true), _passingProof(bounty));
        solverC.submit(bounty, _journal(bounty, address(solverC), 1, 15, true), _passingProof(bounty));

        require(bounty.leader() == address(solverB), "tie replaced earlier leader");
        require(bounty.leaderSequence() == 2, "leader sequence mismatch");
        vm.warp(uint256(bounty.proofDeadline()) + 1);
        bounty.finalizeBestScore();

        require(token.balanceOf(address(solverB)) == SOLVER_REWARD, "solver reward mismatch");
        require(token.balanceOf(address(this)) == 100_000_000_000 - 400_000 + KEEPER_REWARD, "keeper reward mismatch");
        require(token.balanceOf(address(bounty)) == 0, "settled balance remains");
    }

    function testBestScoreLeaderCannotBeExpiredIntoRefunds() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        solverA.submit(bounty, _journal(bounty, address(solverA), 1, 1, true), _passingProof(bounty));
        vm.warp(uint256(bounty.proofDeadline()) + 1);

        _requireRevertSelector(
            address(bounty),
            abi.encodeCall(OpenCompetitionBountyV2Beta3.expireCompetition, ()),
            OpenCompetitionBountyV2Beta3.V2LeaderRequiresFinalization.selector
        );
        bounty.finalizeBestScore();
        require(bounty.winner() == address(solverA), "leader not finalized");
    }

    function testLowerScoreModeAndThreshold() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
            OpenCompetitionBountyV2Beta3.ScoreDirection.LowerIsBetter,
            20,
            factory.PROOF_SYSTEM_GROTH16()
        );
        solverA.submit(bounty, _journal(bounty, address(solverA), 1, 20, true), _passingProof(bounty));
        solverB.submit(bounty, _journal(bounty, address(solverB), 1, 7, true), _passingProof(bounty));
        require(bounty.leader() == address(solverB), "lower score did not lead");

        bytes memory rejected = _journal(bounty, address(solverC), 1, 21, true);
        bytes memory callData = abi.encodeCall(CompetitionV2Actor.submit, (bounty, rejected, _passingProof(bounty)));
        _requireRevertSelector(address(solverC), callData, OpenCompetitionBountyV2Beta3.V2ScoreThresholdNotMet.selector);
    }

    function testInvalidProofDoesNotConsumeNonceAndCanRetry() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        bytes memory journal = _journal(bounty, address(solverA), 7, 1, true);
        bytes memory callData = abi.encodeCall(CompetitionV2Actor.submit, (bounty, journal, bytes("bad")));
        _requireRevertSelector(address(solverA), callData, OpenCompetitionBountyV2Beta3.V2Sp1ProofInvalid.selector);
        require(!bounty.usedSolverNonces(address(solverA), 7), "failed proof consumed nonce");

        solverA.submit(bounty, journal, _passingProof(bounty));
        require(bounty.usedSolverNonces(address(solverA), 7), "valid proof did not consume nonce");
    }

    function testNonceReplayRejectedWithoutSecondPayment() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        bytes memory journal = _journal(bounty, address(solverA), 9, 1, true);
        solverA.submit(bounty, journal, _passingProof(bounty));
        bytes memory callData = abi.encodeCall(CompetitionV2Actor.submit, (bounty, journal, _passingProof(bounty)));
        _requireRevertSelector(address(solverA), callData, OpenCompetitionBountyV2Beta3.V2SolverNonceUsed.selector);
        require(bounty.acceptedSequence() == 1, "replay changed sequence");
    }

    function testJournalCannotReplayAcrossCompetitionOrPolicy() public {
        OpenCompetitionBountyV2Beta3 bountyA = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        OpenCompetitionBountyV2Beta3 bountyB = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        bytes memory journalA = _journal(bountyA, address(solverA), 1, 1, true);
        bytes memory callData = abi.encodeCall(CompetitionV2Actor.submit, (bountyB, journalA, _passingProof(bountyB)));
        _requireRevertSelector(address(solverA), callData, OpenCompetitionBountyV2Beta3.V2JournalScopeMismatch.selector);
    }

    function testRelayedEoaAuthorizationBindsJournalAndProof() public {
        uint256 solverKey = 0xA11CE;
        address solver = vm.addr(solverKey);
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        bytes memory journal = _journal(bounty, solver, 11, 3, true);
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest =
            bounty.entryAuthorizationDigest(solver, 11, keccak256(journal), keccak256(_passingProof(bounty)), deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(solverKey, digest);
        bytes memory signature = abi.encodePacked(r, s, v);

        bounty.submitProofFor(journal, _passingProof(bounty), deadline, signature);
        require(token.balanceOf(solver) == SOLVER_REWARD, "relayed solver unpaid");
        require(
            token.balanceOf(address(this)) == 100_000_000_000 - KEEPER_REWARD - SOLVER_REWARD + KEEPER_REWARD,
            "relay keeper unpaid"
        );
    }

    function testRelayedErc1271Authorization() public {
        CompetitionV2Signer1271 signer = new CompetitionV2Signer1271();
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_PLONK()
        );
        bytes memory journal = _journal(bounty, address(signer), 1, 3, true);
        uint256 deadline = block.timestamp + 1 hours;
        signer.setAcceptedDigest(
            bounty.entryAuthorizationDigest(
                address(signer), 1, keccak256(journal), keccak256(_passingProof(bounty)), deadline
            )
        );

        bounty.submitProofFor(journal, _passingProof(bounty), deadline, bytes("approve"));
        require(token.balanceOf(address(signer)) == SOLVER_REWARD, "1271 solver unpaid");
    }

    function testErc1271ReturnDataIsCappedAndCannotBombRelay() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        CompetitionV2ReturnBombSigner signer = new CompetitionV2ReturnBombSigner();
        bytes memory journal = _journal(bounty, address(signer), 19, 10, true);
        bytes memory proof = _passingProof(bounty);
        uint256 deadline = block.timestamp + 1 hours;

        (bool ok,) = address(bounty).call(abi.encodeCall(bounty.submitProofFor, (journal, proof, deadline, hex"01")));

        require(ok, "return-bomb authorization failed");
        require(bounty.winner() == address(signer), "return-bomb signer did not settle");
    }

    function testExpiredActiveCompetitionPaysKeeperAndRefundsPoolWithoutContributorAction() public {
        OpenCompetitionBountyV2Beta3 bounty = _createPartiallyFunded(
            300_000,
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        funder.approve(token, address(bounty), 750_000);
        funder.fund(bounty, 750_000, BETA_RISK_HASH);
        vm.warp(uint256(bounty.proofDeadline()) + 1);

        uint256 keeperBefore = token.balanceOf(address(solverC));
        vm.prank(address(solverC));
        bounty.expireCompetition();
        require(token.balanceOf(address(solverC)) == keeperBefore + KEEPER_REWARD, "expiry keeper unpaid");

        uint256 creatorBefore = token.balanceOf(address(this));
        uint256 funderBefore = token.balanceOf(address(funder));
        bounty.withdrawRefundFor(address(this));
        bounty.withdrawRefundFor(address(funder));
        require(token.balanceOf(address(this)) - creatorBefore == 285_714, "creator pro rata refund");
        require(token.balanceOf(address(funder)) - funderBefore == 714_286, "funder final refund");
        require(token.balanceOf(address(bounty)) == 0, "refund dust stranded");
        require(bounty.refundPoolRemaining() == 0 && bounty.refundWeightRemaining() == 0, "refund accounting open");
    }

    function testPartialFundingCancellationRefundsEveryReceivedUnit() public {
        OpenCompetitionBountyV2Beta3 bounty = _createPartiallyFunded(
            123_456,
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        uint256 before = token.balanceOf(address(this));
        bounty.cancelFunding();
        bounty.withdrawRefundFor(address(this));
        require(token.balanceOf(address(this)) == before + 123_456, "partial funding not fully refunded");
        require(token.balanceOf(address(bounty)) == 0, "partial refund stranded");
    }

    function testPartialFundingVerifierLossStopsFundingAndRefundsWithoutKeeperCharge() public {
        OpenCompetitionBountyV2Beta3 bounty = _createPartiallyFunded(
            123_456,
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        vm.etch(address(groth16Verifier), hex"");

        funder.approve(token, address(bounty), 1);
        _requireRevertSelector(
            address(funder),
            abi.encodeCall(CompetitionV2Actor.fund, (bounty, 1, BETA_RISK_HASH)),
            OpenCompetitionBountyV2Beta3.V2VerifierUnavailable.selector
        );

        uint256 keeperBefore = token.balanceOf(address(solverC));
        vm.prank(address(solverC));
        bounty.cancelForUnavailableVerifier();
        require(token.balanceOf(address(solverC)) == keeperBefore, "unfunded keeper charged");

        uint256 creatorBefore = token.balanceOf(address(this));
        bounty.withdrawRefundFor(address(this));
        require(token.balanceOf(address(this)) == creatorBefore + 123_456, "partial verifier refund incomplete");
        require(token.balanceOf(address(bounty)) == 0, "partial verifier refund stranded");
    }

    function testVerifierLossCreatesEarlyPermissionlessRefundPath() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        vm.etch(address(groth16Verifier), hex"");
        vm.prank(address(solverC));
        bounty.cancelForUnavailableVerifier();
        require(
            bounty.competitionStatus() == OpenCompetitionBountyV2Beta3.CompetitionStatus.Cancelled,
            "verifier loss not cancelled"
        );
        require(token.balanceOf(address(solverC)) == KEEPER_REWARD, "verifier keeper unpaid");
        bounty.withdrawRefundFor(address(this));
        require(token.balanceOf(address(bounty)) == 0, "verifier refund stranded");
    }

    function testAdapterRejectsAValidProofForTheOtherPinnedProofSystem() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        bytes memory callData = abi.encodeCall(
            CompetitionV2Actor.submit, (bounty, _journal(bounty, address(solverA), 1, 1, true), PLONK_PROOF)
        );
        _requireRevertSelector(address(solverA), callData, OpenCompetitionBountyV2Beta3.V2Sp1ProofInvalid.selector);
    }

    function testSharedReleaseJournalGoldenVectorMatchesExactly() public pure {
        bytes memory encoded = abi.encode(
            OpenCompetitionBountyV2Beta3.Journal({
                domain: 0xa8419ea6c5f9619b70f42d0174b0af0b2b32688c23ebc159efa67232113819db,
                chainId: 84_532,
                competition: 0x1111111111111111111111111111111111111111,
                bountyId: 0x2222222222222222222222222222222222222222222222222222222222222222,
                solver: 0x3333333333333333333333333333333333333333,
                solverNonce: 7,
                submissionHash: 0x4c57655c451f58ed3b530a6c550a6254e99caaef9f2311b26262205d88fc1744,
                evidenceHash: 0x70efee545f9c7d4bd6964f4fa337f41d492ffeb58ca45a013684c74a28aded92,
                proofSystem: 0x0fbfc39a4f588598b55fce747dc8dde3f1b661a9d538dc174b464d210d12a81d,
                programVKey: 0x00750cfab1e0f6964b5fd91a5bda555b64c6de2ad07527e89f315f58b160bff8,
                sourceHash: 0x7a35eaddaabbb0e7cd5960f3a5dca62260e6973261d795327c4e131851e63560,
                elfHash: 0x30e5362125ee226eaafdfd5595fd02d53497be016f34069fe2502fd3492cac5d,
                journalSchemaHash: 0xd9c492538aa0822e8a1d651886e79a2b8ddfc2c3428b3ed92e19d337eefe77d4,
                metricProgramHash: 0x1c27fc20ab65264c7db2997c8b76f78d7291cdb91243481bcae1e88f77beb88a,
                executionPolicyHash: 0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb,
                verificationPolicyHash: 0xc1e5661ee1066b8bf3699a878abf6f42d6ea175a2e80297e859e75b4ded7e2ff,
                settlementPolicyHash: 0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd,
                betaRiskHash: 0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee,
                passed: true,
                score: 4
            })
        );
        require(encoded.length == 640, "journal length drift");
        require(
            keccak256(encoded) == 0x72c279de5c4bbfd0efa5f7c40a29b6e34f4a117cc059ffbe901a1e4b793d5c5f,
            "shared journal drift"
        );
    }

    function testProofAtExactDeadlineQualifiesAndOneSecondLaterDoesNot() public {
        OpenCompetitionBountyV2Beta3 exact = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        vm.warp(exact.proofDeadline());
        solverA.submit(exact, _journal(exact, address(solverA), 1, 1, true), _passingProof(exact));
        require(exact.winner() == address(solverA), "exact deadline rejected");

        OpenCompetitionBountyV2Beta3 late = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        bytes memory lateJournal = _journal(late, address(solverB), 1, 1, true);
        vm.warp(uint256(late.proofDeadline()) + 1);
        bytes memory callData = abi.encodeCall(CompetitionV2Actor.submit, (late, lateJournal, _passingProof(late)));
        _requireRevertSelector(address(solverB), callData, OpenCompetitionBountyV2Beta3.V2ProofDeadlinePassed.selector);
    }

    function testMalformedJournalAndFailedMetricFailClosed() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        bytes memory malformedCall =
            abi.encodeCall(CompetitionV2Actor.submit, (bounty, bytes("short"), _passingProof(bounty)));
        _requireRevertSelector(
            address(solverA), malformedCall, OpenCompetitionBountyV2Beta3.V2JournalDecodeInvalid.selector
        );
        bytes memory failedJournal = _journal(bounty, address(solverA), 1, 1, false);
        bytes memory failedCall =
            abi.encodeCall(CompetitionV2Actor.submit, (bounty, failedJournal, _passingProof(bounty)));
        _requireRevertSelector(
            address(solverA), failedCall, OpenCompetitionBountyV2Beta3.V2JournalReportedFailure.selector
        );
    }

    function testFactoryNeverReceivesFundsOrUsesContributorAllowance() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        require(token.balanceOf(address(factory)) == 0, "factory held funds");
        require(token.allowance(address(this), address(factory)) == 0, "factory allowance used");
        require(factory.isCanonicalCompetition(address(bounty)), "competition not canonical");
    }

    function testNoOpTokenFundingFailsAccountingCheck() public {
        OpenCompetitionBountyV2Beta3 bounty = _createPartiallyFunded(
            100_000,
            OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        token.setSkipTransferFrom(true);
        token.approve(address(bounty), 1);
        bytes memory callData = abi.encodeCall(bounty.fund, (1, BETA_RISK_HASH));
        _requireRevertSelector(
            address(bounty), callData, OpenCompetitionBountyV2Beta3.V2TokenAccountingMismatch.selector
        );
        require(bounty.fundedAmount() == 100_000, "failed transfer changed funding");
    }

    function testGasDoesNotGrowAcrossOneHundredOrTenThousandEntries() public {
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            0,
            factory.PROOF_SYSTEM_GROTH16()
        );
        uint256 gasBefore = gasleft();
        solverA.submit(bounty, _journal(bounty, address(solverA), 1, 1, true), _passingProof(bounty));
        uint256 gasOne = gasBefore - gasleft();

        vm.pauseGasMetering();
        for (uint256 nonce = 2; nonce < 100; nonce++) {
            solverA.submit(bounty, _journal(bounty, address(solverA), nonce, 1, true), _passingProof(bounty));
        }
        vm.resumeGasMetering();
        gasBefore = gasleft();
        solverA.submit(bounty, _journal(bounty, address(solverA), 100, 1, true), _passingProof(bounty));
        uint256 gasHundred = gasBefore - gasleft();

        vm.pauseGasMetering();
        for (uint256 nonce = 101; nonce < 10_000; nonce++) {
            solverA.submit(bounty, _journal(bounty, address(solverA), nonce, 1, true), _passingProof(bounty));
        }
        vm.resumeGasMetering();
        gasBefore = gasleft();
        solverA.submit(bounty, _journal(bounty, address(solverA), 10_000, 1, true), _passingProof(bounty));
        uint256 gasTenThousand = gasBefore - gasleft();

        require(gasHundred <= gasOne * 102 / 100, "100-entry gas grew over 2 percent");
        require(gasTenThousand <= gasOne * 102 / 100, "10000-entry gas grew over 2 percent");
        require(bounty.acceptedSequence() == 10_000, "entry sequence mismatch");
    }

    function testFuzzThresholdIsExact(int128 rawThreshold, int128 rawScore) public {
        int256 threshold = int256(rawThreshold);
        int256 score = int256(rawScore);
        OpenCompetitionBountyV2Beta3 bounty = _createFunded(
            OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
            OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
            threshold,
            factory.PROOF_SYSTEM_GROTH16()
        );
        require(bounty.scoreMeetsThreshold(score) == (score >= threshold), "threshold predicate drift");
    }

    function _createFunded(
        OpenCompetitionBountyV2Beta3.WinnerMode mode,
        OpenCompetitionBountyV2Beta3.ScoreDirection direction,
        int256 threshold,
        bytes32 proofSystem
    ) private returns (OpenCompetitionBountyV2Beta3) {
        return _createPartiallyFunded(SOLVER_REWARD + KEEPER_REWARD, mode, direction, threshold, proofSystem);
    }

    function _createPartiallyFunded(
        uint256 initialFunding,
        OpenCompetitionBountyV2Beta3.WinnerMode mode,
        OpenCompetitionBountyV2Beta3.ScoreDirection direction,
        int256 threshold,
        bytes32 proofSystem
    ) private returns (OpenCompetitionBountyV2Beta3 bounty) {
        OpenCompetitionBountyFactoryV2Beta3.CreateCompetitionParams memory params =
            _params(mode, direction, threshold, proofSystem);
        bytes32 nonce = bytes32(++creationNonce);
        address predicted = factory.predictCompetitionAddress(address(this), params, nonce);
        token.approve(predicted, initialFunding);
        (address competition,) = factory.createCompetition(params, initialFunding, nonce, BETA_RISK_HASH);
        require(competition == predicted, "prediction mismatch");
        return OpenCompetitionBountyV2Beta3(competition);
    }

    function _params(
        OpenCompetitionBountyV2Beta3.WinnerMode mode,
        OpenCompetitionBountyV2Beta3.ScoreDirection direction,
        int256 threshold,
        bytes32 proofSystem
    ) private view returns (OpenCompetitionBountyFactoryV2Beta3.CreateCompetitionParams memory) {
        return OpenCompetitionBountyFactoryV2Beta3.CreateCompetitionParams({
                solverReward: SOLVER_REWARD,
                keeperReward: KEEPER_REWARD,
                fundingDeadline: uint64(block.timestamp + 7 days),
                proofWindowSeconds: 3 days,
                winnerMode: mode,
                scoreDirection: direction,
                scoreThreshold: threshold,
                proofSystem: proofSystem,
                programVKey: PROGRAM_VKEY,
                sourceHash: SOURCE_HASH,
                elfHash: ELF_HASH,
                journalSchemaHash: JOURNAL_SCHEMA_HASH,
                metricProgramHash: METRIC_PROGRAM_HASH,
                executionPolicyHash: EXECUTION_POLICY_HASH,
                verificationPolicyHash: VERIFICATION_POLICY_HASH,
                settlementPolicyHash: SETTLEMENT_POLICY_HASH,
                betaRiskHash: BETA_RISK_HASH
            });
    }

    function _journal(
        OpenCompetitionBountyV2Beta3 bounty,
        address solver,
        uint256 solverNonce,
        int256 score,
        bool passed
    ) private view returns (bytes memory) {
        return abi.encode(
            OpenCompetitionBountyV2Beta3.Journal({
                domain: bounty.JOURNAL_DOMAIN(),
                chainId: block.chainid,
                competition: address(bounty),
                bountyId: bounty.bountyId(),
                solver: solver,
                solverNonce: solverNonce,
                submissionHash: keccak256(abi.encode(SUBMISSION_HASH, solver, solverNonce)),
                evidenceHash: keccak256(abi.encode(EVIDENCE_HASH, solver, solverNonce)),
                proofSystem: bounty.proofSystem(),
                programVKey: PROGRAM_VKEY,
                sourceHash: SOURCE_HASH,
                elfHash: ELF_HASH,
                journalSchemaHash: JOURNAL_SCHEMA_HASH,
                metricProgramHash: METRIC_PROGRAM_HASH,
                executionPolicyHash: EXECUTION_POLICY_HASH,
                verificationPolicyHash: VERIFICATION_POLICY_HASH,
                settlementPolicyHash: SETTLEMENT_POLICY_HASH,
                betaRiskHash: BETA_RISK_HASH,
                passed: passed,
                score: score
            })
        );
    }

    function _passingProof(OpenCompetitionBountyV2Beta3 bounty) private view returns (bytes memory) {
        return bounty.proofSystem() == factory.PROOF_SYSTEM_GROTH16() ? GROTH16_PROOF : PLONK_PROOF;
    }

    function _requireRevertSelector(address target, bytes memory callData, bytes4 expected) private {
        (bool ok, bytes memory result) = target.call(callData);
        require(!ok, "call unexpectedly succeeded");
        require(result.length >= 4, "missing revert selector");
        bytes4 actual;
        assembly ("memory-safe") {
            actual := mload(add(result, 32))
        }
        require(actual == expected, "wrong revert selector");
    }
}

contract CompetitionV2FundingHandler {
    CompetitionV2Token public immutable token;
    OpenCompetitionBountyV2Beta3 public immutable bounty;
    bytes32 public immutable riskHash;

    constructor(CompetitionV2Token token_, OpenCompetitionBountyV2Beta3 bounty_, bytes32 riskHash_) {
        token = token_;
        bounty = bounty_;
        riskHash = riskHash_;
        token_.approve(address(bounty_), type(uint256).max);
    }

    function fund(uint128 rawAmount) external {
        if (bounty.competitionStatus() != OpenCompetitionBountyV2Beta3.CompetitionStatus.Funding) return;
        uint256 remaining = bounty.targetAmount() - bounty.fundedAmount();
        if (remaining == 0) return;
        uint256 amount = uint256(rawAmount) % remaining + 1;
        bounty.fund(amount, riskHash);
    }
}

contract OpenCompetitionBountyV2Beta3InvariantTest {
    VmCompetitionV2 constant vm = VmCompetitionV2(address(uint160(uint256(keccak256("hevm cheat code")))));
    bytes32 constant RISK_HASH = keccak256("invariant-risk");

    CompetitionV2Token token;
    OpenCompetitionBountyFactoryV2Beta3 factory;
    OpenCompetitionBountyV2Beta3 bounty;
    address[] private invariantTargets;

    function setUp() public {
        token = new CompetitionV2Token();
        CompetitionV2Groth16Verifier groth16 = new CompetitionV2Groth16Verifier();
        CompetitionV2PlonkVerifier plonk = new CompetitionV2PlonkVerifier();
        groth16.setAcceptedProof(hex"4388a21c01020304");
        plonk.setAcceptedProof(hex"5a093a2f01020304");
        factory = new OpenCompetitionBountyFactoryV2Beta3(
            address(token),
            address(groth16),
            groth16.VERIFIER_HASH(),
            address(groth16).codehash,
            address(plonk),
            plonk.VERIFIER_HASH(),
            address(plonk).codehash
        );

        OpenCompetitionBountyFactoryV2Beta3.CreateCompetitionParams memory params =
            OpenCompetitionBountyFactoryV2Beta3.CreateCompetitionParams({
                solverReward: 1_000_000,
                keeperReward: 50_000,
                fundingDeadline: uint64(block.timestamp + 30 days),
                proofWindowSeconds: 3 days,
                winnerMode: OpenCompetitionBountyV2Beta3.WinnerMode.BestScore,
                scoreDirection: OpenCompetitionBountyV2Beta3.ScoreDirection.HigherIsBetter,
                scoreThreshold: 0,
                proofSystem: factory.PROOF_SYSTEM_GROTH16(),
                programVKey: keccak256("vkey"),
                sourceHash: keccak256("source"),
                elfHash: keccak256("elf"),
                journalSchemaHash: keccak256("journal"),
                metricProgramHash: keccak256("metric"),
                executionPolicyHash: keccak256("execution"),
                verificationPolicyHash: keccak256("verification"),
                settlementPolicyHash: keccak256("settlement"),
                betaRiskHash: RISK_HASH
            });
        (address competition,) = factory.createCompetition(params, 0, keccak256("invariant"), RISK_HASH);
        bounty = OpenCompetitionBountyV2Beta3(competition);
        CompetitionV2FundingHandler handler = new CompetitionV2FundingHandler(token, bounty, RISK_HASH);
        token.mint(address(handler), 100_000_000);
        invariantTargets.push(address(handler));
    }

    function targetContracts() external view returns (address[] memory) {
        return invariantTargets;
    }

    function invariantEscrowBalanceCoversRecordedFunding() public view {
        require(token.balanceOf(address(bounty)) == bounty.fundedAmount(), "escrow accounting drift");
        require(bounty.fundedAmount() <= bounty.targetAmount(), "overfunded");
    }

    function invariantActivationRequiresExactCoverage() public view {
        if (bounty.competitionStatus() == OpenCompetitionBountyV2Beta3.CompetitionStatus.Active) {
            require(bounty.fundedAmount() == bounty.targetAmount(), "active underfunded");
            require(bounty.proofDeadline() > block.timestamp, "active deadline missing");
        }
    }

    function invariantFactoryNeverCustodiesCompetitionFunds() public view {
        require(token.balanceOf(address(factory)) == 0, "factory custody detected");
    }
}
